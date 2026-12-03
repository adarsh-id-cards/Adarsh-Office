from django.contrib import admin

from .models import Labourer


@admin.register(Labourer)
class LabourerAdmin(admin.ModelAdmin):
    list_display = ("name", "contact_number", "is_active", "is_archived", "joined_date")
    list_filter = ("is_active", "is_archived")
    search_fields = ("name", "contact_number")
    ordering = ("name",)
