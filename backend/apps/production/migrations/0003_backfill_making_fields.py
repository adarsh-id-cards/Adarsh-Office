from django.db import migrations
from django.utils import timezone


def backfill_making_and_unlock_printing(apps, schema_editor):
    ProductionJob = apps.get_model("production", "ProductionJob")
    now = timezone.now()
    ProductionJob.objects.filter(current_stage="design").update(
        current_stage="printing",
        design_status="completed",
        design_approved_at=now,
        design_completed_at=now,
    )
    ProductionJob.objects.exclude(design_status="completed").update(
        design_status="completed",
    )
    ProductionJob.objects.filter(is_production_completed=True, making_location="").update(
        making_location="in_office",
    )
    ProductionJob.objects.filter(is_production_completed=True).update(
        making_status="completed",
    )
    ProductionJob.objects.filter(
        is_production_completed=False,
        assembly_status="in_progress",
    ).update(making_status="in_progress")


class Migration(migrations.Migration):
    dependencies = [
        ("production", "0002_productionjob_making_fields"),
    ]

    operations = [
        migrations.RunPython(backfill_making_and_unlock_printing, migrations.RunPython.noop),
    ]
