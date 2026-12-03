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
