from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("orders", "0002_orderitem_allocated_from_surplus_quantity"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="order",
            name="ck_order_type_original_order_consistency",
        ),
    ]
