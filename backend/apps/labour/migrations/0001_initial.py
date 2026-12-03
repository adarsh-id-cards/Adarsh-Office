import uuid

import apps.labour.models
import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="Labourer",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        help_text="Unique UUIDv4 identifier for this record.",
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                (
                    "created_at",
                    models.DateTimeField(
                        auto_now_add=True,
                        db_index=True,
                        help_text="Timestamp when this record was created.",
                    ),
                ),
                (
                    "updated_at",
                    models.DateTimeField(
                        auto_now=True,
                        help_text="Timestamp when this record was last updated.",
                    ),
                ),
                ("is_archived", models.BooleanField(db_index=True, default=False)),
                ("archived_at", models.DateTimeField(blank=True, null=True)),
                ("archive_reason", models.CharField(blank=True, default="", max_length=255)),
                (
                    "name",
                    models.CharField(
                        db_index=True,
                        help_text="Display name of the labourer.",
                        max_length=150,
                    ),
                ),
                (
                    "normalized_name",
                    models.CharField(
                        db_index=True,
                        editable=False,
                        max_length=150,
                        unique=True,
                    ),
                ),
                (
                    "contact_number",
                    models.CharField(
                        blank=True,
                        default="",
                        help_text="Optional phone or contact number.",
                        max_length=40,
                    ),
                ),
                (
                    "is_active",
                    models.BooleanField(
                        db_index=True,
                        default=True,
                        help_text="Whether the labourer is currently active for work assignments.",
                    ),
                ),
                (
                    "joined_date",
                    models.DateField(
                        default=apps.labour.models.local_today,
                        help_text="Date when the labourer started working with Adarsh.",
                    ),
                ),
                ("notes", models.TextField(blank=True, default="")),
                (
                    "archived_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="%(class)s_archived",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "created_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="created_labourers",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "Labourer",
                "verbose_name_plural": "Labourers",
                "db_table": "pro_office_labourers",
                "ordering": ["name"],
            },
        ),
        migrations.AddConstraint(
            model_name="labourer",
            constraint=models.UniqueConstraint(
                fields=("normalized_name",),
                name="uq_labourer_normalized_name",
            ),
        ),
        migrations.AddConstraint(
            model_name="labourer",
            constraint=models.CheckConstraint(
                condition=models.Q(("normalized_name", ""), _negated=True),
                name="ck_labourer_normalized_name_non_empty",
            ),
        ),
    ]
