"""Read-only API views for inspecting system audit logs."""
from django.db.models import Q, QuerySet
from rest_framework import generics, permissions

from apps.accounts.permissions import HasModulePermission

from .models import AuditLog
from .serializers import AuditLogSerializer


class AuditLogListAPIView(generics.ListAPIView):
    """List recent audit log entries (`GET /api/v1/audit-logs/`).

    Restricted to Owner/Admin or roles granted `audit_logs.view`.
    Supports optional query filtering by `module`, `action`, `order_number`, and `search`.
    """

    serializer_class = AuditLogSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "audit_logs.view"

    def get_queryset(self) -> QuerySet[AuditLog]:
        queryset = AuditLog.objects.select_related("actor").all()
        module = (self.request.query_params.get("module") or "").strip()
        action = (self.request.query_params.get("action") or "").strip()
        order_number = (self.request.query_params.get("order_number") or "").strip()
        search = (self.request.query_params.get("search") or "").strip()
        if module:
            queryset = queryset.filter(module=module)
        if action:
            queryset = queryset.filter(action=action)
        if order_number:
            queryset = queryset.filter(metadata__order_number__iexact=order_number)
        if search:
            queryset = queryset.filter(
                Q(summary__icontains=search)
                | Q(action__icontains=search)
                | Q(actor_username__icontains=search)
                | Q(metadata__order_number__icontains=search)
                | Q(metadata__item_name__icontains=search)
                | Q(metadata__stage_label__icontains=search)
            )
        return queryset
