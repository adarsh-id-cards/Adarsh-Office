# Generated for Pro Office Employee eTRK baseline classification rules.
from django.db import migrations


DEFAULT_PRODUCTIVITY_RULES = [
    {"label": "Adarsh Pro Panel", "pattern": "propanel", "match_field": "window_title", "category": "productive", "priority": 10},
    {"label": "Adarsh Pro Office", "pattern": "pro office", "match_field": "window_title", "category": "productive", "priority": 11},
    {"label": "Adarsh Pro Mail", "pattern": "pro mail", "match_field": "window_title", "category": "productive", "priority": 12},
    {"label": "Adarsh Website", "pattern": "adarshbhopal", "match_field": "window_title", "category": "productive", "priority": 13},
    {"label": "CorelDRAW", "pattern": "coreldrw", "match_field": "process_name", "category": "productive", "priority": 20},
    {"label": "Adobe Photoshop", "pattern": "photoshop", "match_field": "both", "category": "productive", "priority": 21},
    {"label": "Adobe Illustrator", "pattern": "illustrator", "match_field": "both", "category": "productive", "priority": 22},
    {"label": "Adobe Acrobat / PDF", "pattern": "acrobat", "match_field": "process_name", "category": "productive", "priority": 23},
    {"label": "Microsoft Excel", "pattern": "excel", "match_field": "process_name", "category": "productive", "priority": 24},
    {"label": "Microsoft Word", "pattern": "winword", "match_field": "process_name", "category": "productive", "priority": 25},
    {"label": "VS Code", "pattern": "code", "match_field": "process_name", "category": "productive", "priority": 26},
    {"label": "Cursor IDE", "pattern": "cursor", "match_field": "process_name", "category": "productive", "priority": 27},
    {"label": "Canva / Figma", "pattern": "figma", "match_field": "window_title", "category": "productive", "priority": 28},
    {"label": "Canva Design", "pattern": "canva", "match_field": "window_title", "category": "productive", "priority": 29},
    {"label": "YouTube", "pattern": "youtube", "match_field": "window_title", "category": "unproductive", "priority": 40},
    {"label": "Instagram", "pattern": "instagram", "match_field": "window_title", "category": "unproductive", "priority": 41},
    {"label": "Facebook", "pattern": "facebook", "match_field": "window_title", "category": "unproductive", "priority": 42},
    {"label": "Netflix / OTT", "pattern": "netflix", "match_field": "window_title", "category": "unproductive", "priority": 43},
    {"label": "Prime Video", "pattern": "prime video", "match_field": "window_title", "category": "unproductive", "priority": 44},
    {"label": "Gaming / Steam", "pattern": "steam", "match_field": "both", "category": "unproductive", "priority": 45},
    {"label": "VLC Media Player", "pattern": "vlc", "match_field": "process_name", "category": "unproductive", "priority": 46},
    {"label": "File Explorer", "pattern": "explorer", "match_field": "process_name", "category": "neutral", "priority": 80},
    {"label": "WhatsApp", "pattern": "whatsapp", "match_field": "both", "category": "neutral", "priority": 81},
]


def seed_rules(apps, schema_editor):
    ProductivityRule = apps.get_model("employees", "ProductivityRule")
    if ProductivityRule.objects.exists():
        return
    ProductivityRule.objects.bulk_create(
        [ProductivityRule(**spec) for spec in DEFAULT_PRODUCTIVITY_RULES]
    )


def unseed_rules(apps, schema_editor):
    ProductivityRule = apps.get_model("employees", "ProductivityRule")
    labels = [spec["label"] for spec in DEFAULT_PRODUCTIVITY_RULES]
    ProductivityRule.objects.filter(label__in=labels).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("employees", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(seed_rules, reverse_code=unseed_rules),
    ]
