"""Serializers for authentication and user profile endpoints."""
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
    allowed_item_categories = serializers.SerializerMethodField()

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
            "can_access_id_card",
            "can_access_lanyard",
            "can_create_orders",
            "can_delete_orders",
            "can_update_stage",
            "can_dispatch_orders",
            "can_manage_labour",
            "can_manage_clients",
            "can_manage_items",
            "can_manage_employees",
            "allowed_item_categories",
            "permissions",
            "last_login",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_allowed_item_categories(self, obj: User) -> list[str]:
        return obj.get_allowed_item_categories()

    def get_permissions(self, obj: User) -> list[str]:
        role_overrides = self.context.get("role_overrides")
        if role_overrides is not None:
            if not obj.is_active:
                return []
            from .models import MODULE_PERMISSION_CODES, ROLE_DEFAULT_PERMISSIONS

            if obj.is_owner_admin:
                return sorted(
                    set(MODULE_PERMISSION_CODES) | set(ROLE_DEFAULT_PERMISSIONS.get(obj.role, []))
                )
            effective = set(ROLE_DEFAULT_PERMISSIONS.get(obj.role, []))
            for code, is_granted in role_overrides.get(obj.role, []):
                if is_granted:
                    effective.add(code)
                else:
                    effective.discard(code)
            if obj.role == UserRole.OFFICE_WORKER:
                if obj.can_create_orders:
                    effective.add("orders.create")
                else:
                    effective.discard("orders.create")
                if obj.can_delete_orders:
                    effective.add("orders.delete")
                else:
                    effective.discard("orders.delete")
                if obj.can_update_stage:
                    effective.add("production.manage")
                else:
                    effective.discard("production.manage")
                if obj.can_dispatch_orders:
                    effective.add("orders.dispatch")
                else:
                    effective.discard("orders.dispatch")
                if obj.can_manage_labour:
                    effective.add("labour.view")
                    effective.add("labour.manage")
                else:
                    effective.discard("labour.view")
                    effective.discard("labour.manage")
                if obj.can_manage_clients:
                    effective.add("clients.manage")
                else:
                    effective.discard("clients.manage")
                if obj.can_manage_items:
                    effective.add("catalog.manage")
                else:
                    effective.discard("catalog.manage")
                if obj.can_manage_employees:
                    effective.add("employees.view")
                    effective.add("employees.manage")
                else:
                    effective.discard("employees.view")
                    effective.discard("employees.manage")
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
    can_access_id_card = serializers.BooleanField(required=False, default=True)
    can_access_lanyard = serializers.BooleanField(required=False, default=True)
    can_create_orders = serializers.BooleanField(required=False, default=True)
    can_delete_orders = serializers.BooleanField(required=False, default=True)
    can_update_stage = serializers.BooleanField(required=False, default=True)
    can_dispatch_orders = serializers.BooleanField(required=False, default=False)
    can_manage_labour = serializers.BooleanField(required=False, default=True)
    can_manage_clients = serializers.BooleanField(required=False, default=True)
    can_manage_items = serializers.BooleanField(required=False, default=True)
    can_manage_employees = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs: dict) -> dict:
        role = attrs.get("role", UserRole.OFFICE_WORKER)
        if role == UserRole.OWNER_ADMIN:
            for field in (
                "can_access_id_card",
                "can_access_lanyard",
                "can_create_orders",
                "can_delete_orders",
                "can_update_stage",
                "can_dispatch_orders",
                "can_manage_labour",
                "can_manage_clients",
                "can_manage_items",
                "can_manage_employees",
            ):
                attrs[field] = True
        elif role == UserRole.OFFICE_WORKER:
            if not attrs.get("can_access_id_card", True) and not attrs.get("can_access_lanyard", True):
                raise serializers.ValidationError(
                    {"can_access_id_card": "Select at least one product category (ID Card or Lanyard) for a Manager."}
                )
        return attrs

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
            can_access_id_card=bool(validated_data.get("can_access_id_card", True)),
            can_access_lanyard=bool(validated_data.get("can_access_lanyard", True)),
            can_create_orders=bool(validated_data.get("can_create_orders", True)),
            can_delete_orders=bool(validated_data.get("can_delete_orders", True)),
            can_update_stage=bool(validated_data.get("can_update_stage", True)),
            can_dispatch_orders=bool(validated_data.get("can_dispatch_orders", False)),
            can_manage_labour=bool(validated_data.get("can_manage_labour", True)),
            can_manage_clients=bool(validated_data.get("can_manage_clients", True)),
            can_manage_items=bool(validated_data.get("can_manage_items", True)),
            can_manage_employees=bool(validated_data.get("can_manage_employees", False)),
        )


class UpdateUserSerializer(serializers.Serializer):
    """Update an existing internal user's role, status, and Manager permissions."""

    full_name = serializers.CharField(max_length=150, required=False, trim_whitespace=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    role = serializers.ChoiceField(choices=UserRole.choices, required=False)
    is_active = serializers.BooleanField(required=False)
    can_access_id_card = serializers.BooleanField(required=False)
    can_access_lanyard = serializers.BooleanField(required=False)
    can_create_orders = serializers.BooleanField(required=False)
    can_delete_orders = serializers.BooleanField(required=False)
    can_update_stage = serializers.BooleanField(required=False)
    can_dispatch_orders = serializers.BooleanField(required=False)
    can_manage_labour = serializers.BooleanField(required=False)
    can_manage_clients = serializers.BooleanField(required=False)
    can_manage_items = serializers.BooleanField(required=False)
    can_manage_employees = serializers.BooleanField(required=False)

    PERM_FIELDS = (
        "can_access_id_card",
        "can_access_lanyard",
        "can_create_orders",
        "can_delete_orders",
        "can_update_stage",
        "can_dispatch_orders",
        "can_manage_labour",
        "can_manage_clients",
        "can_manage_items",
        "can_manage_employees",
    )

    def validate_email(self, value: str) -> str:
        cleaned = value.replace("\x00", "").strip()
        user = self.context.get("target_user")
        if cleaned:
            qs = User.objects.filter(email__iexact=cleaned)
            if user is not None:
                qs = qs.exclude(pk=user.pk)
            if qs.exists():
                raise serializers.ValidationError("A user with this email already exists.")
        return cleaned

    def validate(self, attrs: dict) -> dict:
        target: User = self.context["target_user"]
        role = attrs.get("role", target.role)
        id_card = attrs.get("can_access_id_card", target.can_access_id_card)
        lanyard = attrs.get("can_access_lanyard", target.can_access_lanyard)
        if role == UserRole.OWNER_ADMIN:
            for field in self.PERM_FIELDS:
                attrs[field] = True
        elif role == UserRole.OFFICE_WORKER and not id_card and not lanyard:
            raise serializers.ValidationError(
                {"can_access_id_card": "Select at least one product category (ID Card or Lanyard) for a Manager."}
            )
        return attrs

    def update(self, instance: User, validated_data: dict) -> User:
        if "full_name" in validated_data:
            instance.full_name = validated_data["full_name"].replace("\x00", "").strip()
        if "email" in validated_data:
            instance.email = (validated_data["email"] or "").strip() or None
        if "role" in validated_data:
            instance.role = validated_data["role"]
            instance.is_staff = instance.role == UserRole.OWNER_ADMIN
        if "is_active" in validated_data:
            instance.is_active = bool(validated_data["is_active"])
        for field in self.PERM_FIELDS:
            if field in validated_data:
                setattr(instance, field, bool(validated_data[field]))
        instance.save()
        return instance


class LoginSerializer(serializers.Serializer):
    """Validate credentials for session login (accepts username or email)."""

    username = serializers.CharField(
        required=True,
        allow_blank=False,
        trim_whitespace=True,
        help_text="Username or work email address.",
    )
    password = serializers.CharField(
        required=True,
        allow_blank=False,
        write_only=True,
        style={"input_type": "password"},
        trim_whitespace=False,
    )

    def validate(self, attrs: dict) -> dict:
        identifier = (attrs.get("username") or "").strip()
        password = attrs.get("password") or ""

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
