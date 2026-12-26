from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("employees", "0004_employee_tracking_schedule"),
    ]

    operations = [
        migrations.AddField(
            model_name="activitysample",
            name="active_input_seconds",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="activitysample",
            name="focus_changes",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="activitysample",
            name="input_events_count",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="activitysample",
            name="mouse_distance_px",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="activitysample",
            name="work_quality",
            field=models.CharField(
                choices=[
                    ("genuine_work", "Real Work"),
                    ("light_engagement", "Light Activity"),
                    ("just_open", "Just Left Open"),
                    ("repetitive_input", "Repetitive Input"),
                    ("idle", "Idle"),
                    ("unclassified", "Legacy"),
                ],
                db_index=True,
                default="unclassified",
                max_length=24,
            ),
        ),
    ]
