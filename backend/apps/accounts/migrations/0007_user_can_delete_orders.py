from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0006_user_can_manage_employees"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="can_delete_orders",
            field=models.BooleanField(
                default=True,
                help_text="Allows Manager users to delete orders.",
            ),
        ),
        migrations.AlterField(
            model_name="user",
            name="can_create_orders",
            field=models.BooleanField(
                default=True,
                help_text="Allows Manager users to create orders.",
            ),
        ),
    ]
