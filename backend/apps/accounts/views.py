"""Authentication, session management, and user profile API views."""
from django.contrib.auth import login, logout, update_session_auth_hash
from django.db.models import Q
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import generics, permissions, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.audit_logs.services import get_client_ip, record_audit_log

from .models import User
from .permissions import HasModulePermission, IsActiveAuthenticated
from .serializers import ChangePasswordSerializer, CreateUserSerializer, LoginSerializer, UserSerializer


@method_decorator(ensure_csrf_cookie, name="dispatch")
class CSRFTokenAPIView(APIView):
    """Issue a CSRF cookie and token for browser session requests (`GET /api/v1/auth/csrf/`)."""

    permission_classes = [permissions.AllowAny]

    def get(self, request: Request, *args, **kwargs) -> Response:
        csrf_token = get_token(request)
        is_authenticated = bool(
            request.user and request.user.is_authenticated and request.user.is_active
        )
        return Response(
            {
                "csrfToken": csrf_token,
                "isAuthenticated": is_authenticated,
            },
            status=status.HTTP_200_OK,
        )


class CheckIdentifierAPIView(APIView):
    """Verify whether a username or work email exists in DB before password step."""

    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request: Request, *args, **kwargs) -> Response:
        raw_data = request.data if isinstance(request.data, dict) else {}
        identifier = str(raw_data.get("username") or "").replace("\x00", "").strip()
        if not identifier:
            return Response(
                {"exists": False, "detail": "Username or work email is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        candidates = list(
            User.objects.filter(
                Q(username__iexact=identifier) | Q(email__iexact=identifier)
            ).only("id", "is_active")
        )
        if not candidates:
            return Response(
                {"exists": False, "detail": "No account found with this username or work email."},
                status=status.HTTP_200_OK,
            )

        if not any(candidate.is_active for candidate in candidates):
            return Response(
                {
                    "exists": False,
                    "detail": "This user account is inactive. Please contact the administrator.",
                },
                status=status.HTTP_200_OK,
            )

        return Response({"exists": True}, status=status.HTTP_200_OK)


class LoginAPIView(APIView):
    """Authenticate an internal user and establish an HTTP-only session cookie (`POST /api/v1/auth/login/`)."""

    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request: Request, *args, **kwargs) -> Response:
        raw_data = request.data if isinstance(request.data, dict) else {}
        serializer = LoginSerializer(data=request.data, context={"request": request})
        if not serializer.is_valid():
            attempted_username = str(raw_data.get("username", "")).replace("\x00", "")[:150]
            record_audit_log(
                action="AUTH_LOGIN_FAILED",
                module="accounts",
                summary=f"Failed sign-in attempt for '{attempted_username or 'unknown'}'",
                actor_username=attempted_username,
                request=request,
            )
            serializer.is_valid(raise_exception=True)

        user: User = serializer.validated_data["user"]
        login(request, user)

        user.last_login_ip = get_client_ip(request)
        user.save(update_fields=["last_login_ip"])

        record_audit_log(
            action="AUTH_LOGIN",
            module="accounts",
            summary=f"User '{user.username}' signed in.",
            actor=user,
            target_type="User",
            target_id=str(user.id),
            request=request,
        )

        csrf_token = get_token(request)
        return Response(
            {
                "user": UserSerializer(user).data,
                "csrfToken": csrf_token,
            },
            status=status.HTTP_200_OK,
        )


class LogoutAPIView(APIView):
    """Terminate the active user session (`POST /api/v1/auth/logout/`)."""

    permission_classes = [IsActiveAuthenticated]

    def post(self, request: Request, *args, **kwargs) -> Response:
        user = request.user
        record_audit_log(
            action="AUTH_LOGOUT",
            module="accounts",
            summary=f"User '{user.username}' signed out.",
            actor=user,
            target_type="User",
            target_id=str(user.id),
            request=request,
        )
        logout(request)
        return Response(
            {"detail": "Successfully signed out."},
            status=status.HTTP_200_OK,
        )


class CurrentUserAPIView(APIView):
    """Return the currently authenticated user's profile and capabilities (`GET /api/v1/auth/me/`)."""

    permission_classes = [IsActiveAuthenticated]

    def get(self, request: Request, *args, **kwargs) -> Response:
        return Response(
            {"user": UserSerializer(request.user).data},
            status=status.HTTP_200_OK,
        )


class ChangePasswordAPIView(APIView):
    """Change the password for the authenticated user (`POST /api/v1/auth/password/change/`)."""

    permission_classes = [IsActiveAuthenticated]

    def post(self, request: Request, *args, **kwargs) -> Response:
        serializer = ChangePasswordSerializer(
            data=request.data,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)

        user: User = request.user
        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password", "updated_at"])
        update_session_auth_hash(request, user)

        record_audit_log(
            action="AUTH_PASSWORD_CHANGED",
            module="accounts",
            summary=f"User '{user.username}' changed their password.",
            actor=user,
            target_type="User",
            target_id=str(user.id),
            request=request,
        )

        return Response(
            {"detail": "Password updated successfully."},
            status=status.HTTP_200_OK,
        )


class UserListAPIView(generics.ListCreateAPIView):
    """Directory of internal user accounts (`GET / POST /api/v1/auth/users/`)."""

    serializer_class = UserSerializer
    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    queryset = User.objects.all().order_by("full_name", "username")

    def get_permissions(self):
        if self.request.method == "POST":
            self.required_permission = "users.manage"
        else:
            self.required_permission = "users.view"
        return super().get_permissions()

    def get_serializer_class(self):
        if self.request.method == "POST":
            return CreateUserSerializer
        return UserSerializer

    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = CreateUserSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        created_user = serializer.save()

        from apps.common.pro_mail import notify_user_created

        try:
            notify_user_created(created_user)
        except Exception:
            pass

        record_audit_log(
            action="USER_CREATED",
            module="accounts",
            summary=f"Created user '{created_user.username}' with role '{created_user.role_label}'.",
            actor=request.user,
            target_type="User",
            target_id=str(created_user.id),
            request=request,
        )

        return Response(
            UserSerializer(created_user, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )

    def get_serializer_context(self) -> dict:
        context = super().get_serializer_context()
        from collections import defaultdict
        from .models import RolePermission

        overrides_by_role: dict[str, list[tuple[str, bool]]] = defaultdict(list)
        for role, code, is_granted in RolePermission.objects.values_list(
            "role", "permission_code", "is_granted"
        ):
            overrides_by_role[role].append((code, is_granted))
        context["role_overrides"] = dict(overrides_by_role)
        return context


class UserDetailAPIView(APIView):
    """Retrieve or update an internal user account (`GET / PATCH /api/v1/auth/users/<uuid:pk>/`)."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "users.manage"

    def get(self, request: Request, pk: str, *args, **kwargs) -> Response:
        from django.shortcuts import get_object_or_404
        user = get_object_or_404(User, pk=pk)
        return Response(UserSerializer(user).data)

    def patch(self, request: Request, pk: str, *args, **kwargs) -> Response:
        from django.shortcuts import get_object_or_404
        from .serializers import UpdateUserSerializer

        user = get_object_or_404(User, pk=pk)
        serializer = UpdateUserSerializer(
            user,
            data=request.data,
            partial=True,
            context={"target_user": user},
        )
        serializer.is_valid(raise_exception=True)
        updated = serializer.save()

        record_audit_log(
            action="USER_UPDATED",
            module="accounts",
            summary=(
                f"Updated user '{updated.username}' "
                f"(role={updated.role_label}, id_card={updated.can_access_id_card}, lanyard={updated.can_access_lanyard})."
            ),
            actor=request.user,
            target_type="User",
            target_id=str(updated.id),
            request=request,
        )
        return Response(UserSerializer(updated).data, status=status.HTTP_200_OK)
