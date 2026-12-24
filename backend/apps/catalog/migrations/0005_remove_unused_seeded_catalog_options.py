"""Remove unused seeded catalog options and sync custom card types used on orders."""
import uuid

from django.db import migrations
from django.utils.text import slugify


SEEDED_CODES = [
    "lanyard_12mm",
    "lanyard_16mm",
    "lanyard_20mm",
    "card_pvc_cr80",
    "card_pvc_matte",
    "card_rfid_125khz",
    "card_mifare_1k",
    "holder_soft_pvc",
    "holder_rigid_crystal",
    "holder_moulded_coloured",
    "hook_dog_metal",
    "hook_fish_oval",
    "hook_thumb_metal",
    "acc_yoyo_reel",
    "acc_safety_breakaway",
    "acc_eyelet_punch",
]


def cleanup_unused_seeded_and_sync_used_items(apps, schema_editor) -> None:
    CatalogOption = apps.get_model("catalog", "CatalogOption")
    OrderItem = apps.get_model("orders", "OrderItem")

    # 1. Promote any free-text custom card type names already used in orders into Items
    for item in OrderItem.objects.exclude(card_type_custom_name="").filter(
        card_type_option__isnull=True
    ):
        clean_name = " ".join((item.card_type_custom_name or "").strip().split())
        if not clean_name:
            continue
        existing = CatalogOption.objects.filter(
            category="card_type",
            name__iexact=clean_name,
        ).first()
        if existing is None:
            base_slug = slugify(clean_name)[:32] or "card"
            existing = CatalogOption.objects.create(
                category="card_type",
                code=f"custom_card_type_{base_slug}_{uuid.uuid4().hex[:6]}",
                name=clean_name,
                applicable_to="id_card",
                sort_order=100,
                is_archived=False,
            )
        elif existing.is_archived:
            existing.is_archived = False
            existing.save(update_fields=["is_archived"])
        item.card_type_option = existing
        item.save(update_fields=["card_type_option"])

    # 2. Keep only seeded options actually referenced by at least one OrderItem
    used_ids: set = set()
    for field in (
        "card_type_option_id",
        "lanyard_size_option_id",
        "holder_option_id",
        "hook_option_id",
    ):
        used_ids.update(
            OrderItem.objects.exclude(**{f"{field}__isnull": True}).values_list(
                field, flat=True
            )
        )
    through_model = OrderItem.accessories.through
    used_ids.update(through_model.objects.values_list("catalogoption_id", flat=True))

    unused_seeded = CatalogOption.objects.filter(code__in=SEEDED_CODES).exclude(id__in=used_ids)
    unused_seeded.delete()


class Migration(migrations.Migration):
    dependencies = [
        ("catalog", "0004_seed_lanyard_batch_capacities"),
        ("orders", "0005_order_audience_type_order_idx_order_client_audience"),
    ]

    operations = [
        migrations.RunPython(
            cleanup_unused_seeded_and_sync_used_items,
            reverse_code=migrations.RunPython.noop,
        ),
    ]
