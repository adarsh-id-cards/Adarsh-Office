from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0005_user_can_create_orders_user_can_dispatch_orders_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="can_manage_employees",
            field=models.BooleanField(
                default=False,
                help_text="Allows Manager users to view and manage employee tracking & eTRK productivity metrics.",
            ),
        ),
    ]
