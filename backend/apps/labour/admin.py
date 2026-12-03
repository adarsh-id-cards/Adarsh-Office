from django.contrib import admin

from .models import Labourer, LabourMaterialTransaction


@admin.register(Labourer)
class LabourerAdmin(admin.ModelAdmin):
    list_display = ("name", "contact_number", "is_active", "is_archived", "joined_date")
    list_filter = ("is_active", "is_archived")
    search_fields = ("name", "contact_number")
    ordering = ("name",)


@admin.register(LabourMaterialTransaction)
class LabourMaterialTransactionAdmin(admin.ModelAdmin):
    list_display = ("labourer", "transaction_type", "material_name", "quantity", "unit", "recorded_at")
    list_filter = ("transaction_type", "unit")
    search_fields = ("labourer__name", "material_name", "notes")
    ordering = ("-recorded_at",)
