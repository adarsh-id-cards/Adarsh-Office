"""Office-managed Labourer models for Pro Office.

Labourers do not log into Pro Office; office staff manage their directory,
availability status, and work assignments from the Order Workspace and Labour module.
"""
from datetime import date

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.utils import timezone

from apps.common.models import ArchivableModel, TimeStampedUUIDModel


def local_today() -> date:
    return timezone.localdate()


def clean_labourer_name(raw_name: str) -> str:
    if not raw_name:
        return ""
    return " ".join(raw_name.strip().split())


def normalize_labourer_name(raw_name: str) -> str:
    return clean_labourer_name(raw_name).lower()


class Labourer(TimeStampedUUIDModel, ArchivableModel):
    """Floor or external labourer managed by office staff (never a login user)."""

    name = models.CharField(
        max_length=150,
        db_index=True,
        help_text="Display name of the labourer.",
    )
    normalized_name = models.CharField(
        max_length=150,
        unique=True,
        db_index=True,
        editable=False,
    )
    contact_number = models.CharField(
        max_length=40,
        blank=True,
        default="",
        help_text="Optional phone or contact number.",
    )
    is_active = models.BooleanField(
        default=True,
        db_index=True,
        help_text="Whether the labourer is currently active for work assignments.",
    )
    joined_date = models.DateField(
        default=local_today,
        help_text="Date when the labourer started working with Adarsh.",
    )
    notes = models.TextField(
        blank=True,
        default="",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_labourers",
    )

    class Meta:
        db_table = "pro_office_labourers"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["normalized_name"],
                name="uq_labourer_normalized_name",
            ),
            models.CheckConstraint(
                condition=~models.Q(normalized_name=""),
                name="ck_labourer_normalized_name_non_empty",
            ),
        ]
        verbose_name = "Labourer"
        verbose_name_plural = "Labourers"

    def __str__(self) -> str:
        return self.name

    def clean(self) -> None:
        super().clean()
        self.name = clean_labourer_name(self.name)
        self.normalized_name = normalize_labourer_name(self.name)
        if not self.normalized_name:
            raise ValidationError({"name": "Labourer name cannot be blank."})

        dup = (
            Labourer.objects.filter(normalized_name=self.normalized_name)
            .exclude(pk=self.pk)
            .first()
        )
        if dup is not None:
            raise ValidationError(
                {"name": f"A labourer named '{dup.name}' already exists."}
            )

    def save(self, *args, **kwargs) -> None:
        self.name = clean_labourer_name(self.name)
        self.normalized_name = normalize_labourer_name(self.name)
        if self.is_archived:
            self.is_active = False
        self.full_clean()
        super().save(*args, **kwargs)


def clean_material_text(raw_value: str) -> str:
    if not raw_value:
        return ""
    return " ".join(raw_value.strip().split())


def normalize_material_text(raw_value: str) -> str:
    return clean_material_text(raw_value).lower()


class MaterialTransactionType(models.TextChoices):
    GIVEN = "given", "Given to Labour"
    RETURNED = "returned", "Returned / Deducted"
    USED = "used", "Used on Completed Order"


class LabourMaterialTransaction(TimeStampedUUIDModel):
    """Ledger entry tracking custom & order raw materials given to, returned by, or used by a labourer."""

    labourer = models.ForeignKey(
        Labourer,
        on_delete=models.CASCADE,
        related_name="material_transactions",
    )
    transaction_type = models.CharField(
        max_length=16,
        choices=MaterialTransactionType.choices,
        default=MaterialTransactionType.GIVEN,
        db_index=True,
    )
    material_name = models.CharField(
        max_length=150,
        help_text="Custom or order-derived raw material name.",
    )
    normalized_name = models.CharField(
        max_length=150,
        db_index=True,
        editable=False,
    )
    unit = models.CharField(
        max_length=32,
        default="pcs",
        help_text="Custom or standard unit (e.g. pcs, rolls, meters, kg, boxes).",
    )
    normalized_unit = models.CharField(
        max_length=32,
        default="pcs",
        db_index=True,
        editable=False,
    )
    quantity = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        help_text="Positive quantity given, returned, or consumed.",
    )
    production_job = models.ForeignKey(
        "production.ProductionJob",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="labour_material_transactions",
    )
    making_assignment = models.ForeignKey(
        "production.MakingAssignment",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="material_transactions",
    )
    notes = models.TextField(blank=True, default="")
    recorded_at = models.DateTimeField(default=timezone.now, db_index=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="recorded_labour_materials",
    )

    class Meta:
        db_table = "pro_office_labour_material_transactions"
        ordering = ["-recorded_at", "-created_at"]
        indexes = [
            models.Index(
                fields=["labourer", "normalized_name", "normalized_unit"],
                name="idx_lab_mat_lookup",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0),
                name="ck_labour_material_qty_gt_zero",
            ),
            models.CheckConstraint(
                condition=~models.Q(normalized_name=""),
                name="ck_labour_material_name_non_empty",
            ),
        ]
        verbose_name = "Labour Material Transaction"
        verbose_name_plural = "Labour Material Transactions"

    def __str__(self) -> str:
        return f"{self.labourer.name}: {self.get_transaction_type_display()} {self.quantity} {self.unit} {self.material_name}"

    def clean(self) -> None:
        super().clean()
        self.material_name = clean_material_text(self.material_name)
        self.normalized_name = normalize_material_text(self.material_name)
        self.unit = clean_material_text(self.unit) or "pcs"
        self.normalized_unit = normalize_material_text(self.unit) or "pcs"
        if not self.normalized_name:
            raise ValidationError({"material_name": "Material name cannot be blank."})
        if self.quantity is None or self.quantity <= 0:
            raise ValidationError({"quantity": "Quantity must be greater than zero."})

    def save(self, *args, **kwargs) -> None:
        self.material_name = clean_material_text(self.material_name)
        self.normalized_name = normalize_material_text(self.material_name)
        self.unit = clean_material_text(self.unit) or "pcs"
        self.normalized_unit = normalize_material_text(self.unit) or "pcs"
        self.full_clean()
        super().save(*args, **kwargs)
