"""User and Role Permission models for Pro Office.

Phase 1 implements:
- Internal user accounts with UUID primary keys (`TimeStampedUUIDModel`).
- Initial roles:
  1. `owner_admin` (Owner / Admin)
  2. `office_worker` (Office Worker)
- Extensible module permission system (`RolePermission` + default role capability baseline).
- Strictly prohibits labourer login accounts.
"""
from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.db import models

from apps.common.models import TimeStampedUUIDModel

from .managers import UserManager


class UserRole(models.TextChoices):
    OWNER_ADMIN = "owner_admin", "Owner / Admin"
    OFFICE_WORKER = "office_worker", "Manager"
    LABOUR = "labour", "Labour"


ROLE_DEFAULT_PERMISSIONS: dict[str, list[str]] = {
    UserRole.OWNER_ADMIN: [
        "dashboard.view",
        "clients.view",
        "clients.manage",
        "orders.view",
        "orders.manage",
        "orders.create",
        "orders.delete",
        "orders.dispatch",
        "catalog.manage",
        "production.view",
        "production.manage",
        "labour.view",
        "labour.manage",
        "employees.view",
        "employees.manage",
        "settings.view",
        "settings.manage",
        "users.view",
        "users.manage",
        "audit_logs.view",
    ],
    UserRole.OFFICE_WORKER: [
        "dashboard.view",
        "clients.view",
        "clients.manage",
        "orders.view",
        "orders.manage",
        "orders.create",
        "orders.delete",
        "catalog.manage",
        "production.view",
        "production.manage",
        "labour.view",
        "labour.manage",
    ],
    UserRole.LABOUR: [],
}

MODULE_PERMISSION_CODES: tuple[str, ...] = tuple(ROLE_DEFAULT_PERMISSIONS[UserRole.OWNER_ADMIN])


class RolePermission(TimeStampedUUIDModel):
    """Extensible database-backed permission overrides per role.

    Allows future phases or administrative configuration to grant or revoke
    specific module capability codes without rewriting the authentication model.
    """

    role = models.CharField(
        max_length=32,
        choices=UserRole.choices,
        db_index=True,
        help_text="Internal role to which this permission rule applies.",
    )
    permission_code = models.CharField(
        max_length=80,
        db_index=True,
        help_text="Module capability identifier (e.g. 'orders.manage', 'audit_logs.view').",
    )
    description = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text="Human-readable explanation of this capability.",
    )
    is_granted = models.BooleanField(
        default=True,
        help_text="True to grant capability; False to explicitly revoke capability.",
    )

    class Meta:
        db_table = "pro_office_role_permissions"
        ordering = ["role", "permission_code"]
        constraints = [
            models.UniqueConstraint(
                fields=["role", "permission_code"],
                name="uq_role_permission_code",
            ),
            models.CheckConstraint(
                condition=models.Q(role__in=["owner_admin", "office_worker"]),
                name="ck_role_permission_valid_role",
            ),
        ]
        verbose_name = "Role Permission"
        verbose_name_plural = "Role Permissions"

    def __str__(self) -> str:
        state = "ALLOW" if self.is_granted else "DENY"
        return f"{self.role} -> {self.permission_code} ({state})"


class User(AbstractBaseUser, PermissionsMixin, TimeStampedUUIDModel):
    """Custom internal user model for Adarsh ID Cards — Pro Office."""

    username = models.CharField(
        max_length=150,
        unique=True,
        db_index=True,
        help_text="Unique login username for the office staff member or administrator.",
    )
    email = models.EmailField(
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="Optional work email address.",
    )
    full_name = models.CharField(
        max_length=150,
        help_text="Full display name of the staff member.",
    )
    role = models.CharField(
        max_length=32,
        choices=UserRole.choices,
        default=UserRole.OFFICE_WORKER,
        db_index=True,
        help_text="Primary organizational role within Pro Office.",
    )
    is_active = models.BooleanField(
        default=True,
        db_index=True,
        help_text="Designates whether this user can sign in.",
    )
    is_staff = models.BooleanField(
        default=False,
        help_text="Designates whether the user can access the Django admin site.",
    )
    can_access_id_card = models.BooleanField(
        default=True,
        help_text="Allows Manager users to view and manage ID Card orders and items.",
    )
    can_access_lanyard = models.BooleanField(
        default=True,
        help_text="Allows Manager users to view and manage Lanyard orders and items.",
    )
    can_create_orders = models.BooleanField(
        default=True,
        help_text="Allows Manager users to create orders.",
    )
    can_delete_orders = models.BooleanField(
        default=True,
        help_text="Allows Manager users to delete orders.",
    )
    can_update_stage = models.BooleanField(
        default=True,
        help_text="Allows Manager users to update design, printing, making, and order stage.",
    )
    can_dispatch_orders = models.BooleanField(
        default=False,
        help_text="Allows Manager users to perform final order dispatch / nil clearance.",
    )
    can_manage_labour = models.BooleanField(
        default=True,
        help_text="Allows Manager users to access and manage the Labour module.",
    )
    can_manage_clients = models.BooleanField(
        default=True,
        help_text="Allows Manager users to create, edit, and archive clients.",
    )
    can_manage_items = models.BooleanField(
        default=True,
        help_text="Allows Manager users to create, edit, and archive item catalog options.",
    )
    can_manage_employees = models.BooleanField(
        default=False,
        help_text="Allows Manager users to view and manage employee tracking & eTRK productivity metrics.",
    )
    last_login_ip = models.GenericIPAddressField(
        null=True,
        blank=True,
        help_text="IP address recorded during the most recent login.",
    )

    objects = UserManager()

    USERNAME_FIELD = "username"
    REQUIRED_FIELDS = ["email", "full_name"]

    class Meta:
        db_table = "pro_office_users"
        ordering = ["full_name", "username"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(role__in=["owner_admin", "office_worker", "labour"]),
                name="ck_user_valid_internal_role",
            ),
        ]
        indexes = [
            models.Index(fields=["role", "is_active"], name="idx_user_role_active"),
        ]
        verbose_name = "User"
        verbose_name_plural = "Users"

    def __str__(self) -> str:
        return f"{self.full_name} ({self.username})"

    @property
    def is_owner_admin(self) -> bool:
        return self.role == UserRole.OWNER_ADMIN or self.is_superuser

    @property
    def role_label(self) -> str:
        return dict(UserRole.choices).get(self.role, self.role)

    def get_allowed_item_categories(self) -> list[str]:
        """Return product categories accessible to this user ('id_card', 'lanyard')."""
        if self.is_owner_admin:
            return ["id_card", "lanyard"]
        cats: list[str] = []
        if self.can_access_id_card:
            cats.append("id_card")
        if self.can_access_lanyard:
            cats.append("lanyard")
        return cats

    def can_access_item_category(self, category: str) -> bool:
        """True if user can view/manage the given order item category."""
        if self.is_owner_admin:
            return True
        return category in self.get_allowed_item_categories()

    def get_effective_permissions(self) -> list[str]:
        """Resolve effective module permission codes for this user."""
        if not self.is_active:
            return []

        if self.is_owner_admin:
            return sorted(set(MODULE_PERMISSION_CODES) | set(ROLE_DEFAULT_PERMISSIONS.get(self.role, [])))

        effective = set(ROLE_DEFAULT_PERMISSIONS.get(self.role, []))
        overrides = RolePermission.objects.filter(role=self.role).values_list(
            "permission_code", "is_granted"
        )
        for code, is_granted in overrides:
            if is_granted:
                effective.add(code)
            else:
                effective.discard(code)

        if self.role == UserRole.OFFICE_WORKER:
            if self.can_create_orders:
                effective.add("orders.create")
            else:
                effective.discard("orders.create")

            if self.can_delete_orders:
                effective.add("orders.delete")
            else:
                effective.discard("orders.delete")

            if self.can_update_stage:
                effective.add("production.manage")
            else:
                effective.discard("production.manage")

            if self.can_dispatch_orders:
                effective.add("orders.dispatch")
            else:
                effective.discard("orders.dispatch")

            if self.can_manage_labour:
                effective.add("labour.view")
                effective.add("labour.manage")
            else:
                effective.discard("labour.view")
                effective.discard("labour.manage")

            if self.can_manage_clients:
                effective.add("clients.manage")
            else:
                effective.discard("clients.manage")

            if self.can_manage_items:
                effective.add("catalog.manage")
            else:
                effective.discard("catalog.manage")

            if self.can_manage_employees:
                effective.add("employees.view")
                effective.add("employees.manage")
            else:
                effective.discard("employees.view")
                effective.discard("employees.manage")

        return sorted(effective)

    def has_module_permission(self, permission_code: str) -> bool:
        """Check whether the user holds a specific Pro Office module capability."""
        if not self.is_active:
            return False
        if self.is_superuser:
            return True
        return permission_code in self.get_effective_permissions()
