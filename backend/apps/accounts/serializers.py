"""Serializers for authentication and user profile endpoints."""
from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.db.models import Q
from rest_framework import serializers

from .models import User, UserRole


class UserSerializer(serializers.ModelSerializer):
    """Read-only representation of an authenticated internal user."""

    role_label = serializers.CharField(read_only=True)
    is_owner_admin = serializers.BooleanField(read_only=True)
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "email",
            "full_name",
            "role",
            "role_label",
            "is_owner_admin",
            "is_active",
            "permissions",
            "last_login",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_permissions(self, obj: User) -> list[str]:
        role_overrides = self.context.get("role_overrides")
        if role_overrides is not None:
            if not obj.is_active:
                return []
            from .models import MODULE_PERMISSION_CODES, ROLE_DEFAULT_PERMISSIONS

            if obj.is_superuser:
                return sorted(
                    set(MODULE_PERMISSION_CODES) | set(ROLE_DEFAULT_PERMISSIONS.get(obj.role, []))
                )
            effective = set(ROLE_DEFAULT_PERMISSIONS.get(obj.role, []))
            for code, is_granted in role_overrides.get(obj.role, []):
                if is_granted:
                    effective.add(code)
                else:
                    effective.discard(code)
            return sorted(effective)
        return obj.get_effective_permissions()


class CreateUserSerializer(serializers.Serializer):
    """Create a new internal user account (Admin, Manager, or Labour)."""

    full_name = serializers.CharField(max_length=150, trim_whitespace=True)
    username = serializers.CharField(max_length=150, trim_whitespace=True)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    password = serializers.CharField(
        min_length=8,
        write_only=True,
        style={"input_type": "password"},
        trim_whitespace=False,
    )
    role = serializers.ChoiceField(choices=UserRole.choices, default=UserRole.OFFICE_WORKER)

    def validate_username(self, value: str) -> str:
        cleaned = value.replace("\x00", "").strip()
        if not cleaned:
            raise serializers.ValidationError("Username is required.")
        if User.objects.filter(username__iexact=cleaned).exists():
            raise serializers.ValidationError("A user with this username already exists.")
        return cleaned

    def validate_email(self, value: str) -> str:
        cleaned = value.replace("\x00", "").strip()
        if cleaned and User.objects.filter(email__iexact=cleaned).exists():
            raise serializers.ValidationError("A user with this email already exists.")
        return cleaned

    def validate_password(self, value: str) -> str:
        validate_password(value)
        return value

    def create(self, validated_data: dict) -> User:
        email = (validated_data.get("email") or "").strip() or None
        role = validated_data["role"]
        return User.objects.create_user(
            username=validated_data["username"],
            password=validated_data["password"],
            email=email,
            full_name=validated_data["full_name"].replace("\x00", "").strip(),
            role=role,
            is_staff=(role == UserRole.OWNER_ADMIN),
        )


class LoginSerializer(serializers.Serializer):
    """Validate credentials for session login (accepts username or email)."""

    username = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        trim_whitespace=True,
        help_text="Username or work email address.",
    )
    password = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        write_only=True,
        style={"input_type": "password"},
        trim_whitespace=False,
    )

    def validate(self, attrs: dict) -> dict:
        identifier = (attrs.get("username") or "").strip()
        password = attrs.get("password") or ""

        # NOTE (TEST-MODE AUTH BYPASS):
        # Enabled via settings.AUTH_TEST_BYPASS in config/settings/development.py for frictionless local testing.
        # When False (production & tests), full username + password verification below runs normally.
        if getattr(settings, "AUTH_TEST_BYPASS", False):
            user = None
            if identifier:
                user = User.objects.filter(
                    Q(username__iexact=identifier) | Q(email__iexact=identifier),
                    is_active=True,
                ).first()
            if user is None:
                user = (
                    User.objects.filter(is_active=True, role="owner_admin").order_by("created_at").first()
                    or User.objects.filter(is_active=True).order_by("created_at").first()
                )
            if user is None:
                raise serializers.ValidationError("No active user account exists in the database.")
            attrs["user"] = user
            return attrs

        if not identifier or not password:
            raise serializers.ValidationError("Both username and password are required.")

        # Allow login via either username or email (case-insensitive)
        candidates = list(
            User.objects.filter(
                Q(username__iexact=identifier) | Q(email__iexact=identifier)
            ).only("id", "username", "password", "is_active")
        )

        request = self.context.get("request")
        matched_inactive = False
        authenticated_user = None

        for candidate in candidates:
            if candidate.check_password(password):
                if not candidate.is_active:
                    matched_inactive = True
                    continue
                authenticated_user = authenticate(
                    request=request,
                    username=candidate.username,
                    password=password,
                )
                if authenticated_user is not None:
                    break

        if authenticated_user is None and not candidates:
            authenticated_user = authenticate(
                request=request, username=identifier, password=password
            )

        if authenticated_user is None:
            if matched_inactive:
                raise serializers.ValidationError(
                    "This user account is inactive. Please contact the administrator."
                )
            raise serializers.ValidationError("Invalid username or password.")

        if not authenticated_user.is_active:
            raise serializers.ValidationError("This user account is inactive.")

        attrs["user"] = authenticated_user
        return attrs


class ChangePasswordSerializer(serializers.Serializer):
    """Validate password change request for the current authenticated user."""

    current_password = serializers.CharField(
        required=True,
        write_only=True,
        trim_whitespace=False,
    )
    new_password = serializers.CharField(
        required=True,
        write_only=True,
        trim_whitespace=False,
    )
    confirm_password = serializers.CharField(
        required=True,
        write_only=True,
        trim_whitespace=False,
    )

    def validate_current_password(self, value: str) -> str:
        user = self.context["request"].user
        if not user.check_password(value):
            raise serializers.ValidationError("Current password is incorrect.")
        return value

    def validate(self, attrs: dict) -> dict:
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError(
                {"confirm_password": "New password and confirmation do not match."}
            )
        if attrs["current_password"] == attrs["new_password"]:
            raise serializers.ValidationError(
                {"new_password": "New password must be different from your current password."}
            )

        user = self.context["request"].user
        validate_password(attrs["new_password"], user=user)
        return attrs
