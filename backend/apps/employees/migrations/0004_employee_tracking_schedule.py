import datetime
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("employees", "0003_employeedevice_encrypted_token"),
    ]

    operations = [
        migrations.AddField(
            model_name="employee",
            name="shift_end_time",
            field=models.TimeField(
                default=datetime.time(19, 0),
                help_text="Daily tracking end time (local time).",
            ),
        ),
        migrations.AddField(
            model_name="employee",
            name="shift_start_time",
            field=models.TimeField(
                default=datetime.time(10, 0),
                help_text="Daily tracking start time (local time).",
            ),
        ),
        migrations.AddField(
            model_name="employee",
            name="track_only_shift_hours",
            field=models.BooleanField(
                default=False,
                help_text="When enabled, only capture & track employee activity between shift_start_time and shift_end_time.",
            ),
        ),
        migrations.AlterField(
            model_name="employeedevice",
            name="current_status",
            field=models.CharField(
                choices=[
                    ("active", "Active"),
                    ("idle", "Idle"),
                    ("off_shift", "Off Shift"),
                    ("offline", "Offline"),
                ],
                default="offline",
                max_length=16,
            ),
        ),
    ]
