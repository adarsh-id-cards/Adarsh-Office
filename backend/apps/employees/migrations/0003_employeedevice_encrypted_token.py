from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("employees", "0002_seed_default_rules"),
    ]

    operations = [
        migrations.AddField(
            model_name="employeedevice",
            name="encrypted_token",
            field=models.TextField(blank=True, default=""),
        ),
    ]
