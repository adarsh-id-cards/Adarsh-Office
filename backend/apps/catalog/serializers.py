"""Serializers for specification catalog options."""
from rest_framework import serializers

from .models import ApplicableProduct, CatalogCategory, CatalogOption


class CatalogOptionSerializer(serializers.ModelSerializer):
    category_label = serializers.CharField(source="get_category_display", read_only=True)
    usage_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = CatalogOption
        fields = [
            "id",
            "category",
            "category_label",
            "code",
            "name",
            "description",
            "applicable_to",
            "sort_order",
            "batch_capacity",
            "usage_count",
            "is_archived",
        ]
        read_only_fields = fields


class CatalogOptionCreateSerializer(serializers.Serializer):
    """Input serializer for creating custom catalog specification options."""

    category = serializers.ChoiceField(choices=CatalogCategory.choices)
    name = serializers.CharField(max_length=120, trim_whitespace=True)
    description = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    applicable_to = serializers.ChoiceField(
        choices=ApplicableProduct.choices,
        required=False,
    )
    batch_capacity = serializers.IntegerField(
        min_value=1, max_value=500, required=False, allow_null=True
    )


class CatalogOptionUpdateSerializer(serializers.Serializer):
    """Input serializer for updating an existing catalog specification option."""

    name = serializers.CharField(max_length=120, trim_whitespace=True, required=False)
    description = serializers.CharField(max_length=255, required=False, allow_blank=True)
    batch_capacity = serializers.IntegerField(
        min_value=1, max_value=500, required=False, allow_null=True
    )
