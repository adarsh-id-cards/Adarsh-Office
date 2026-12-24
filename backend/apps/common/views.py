"""Health check and system status endpoints.

Does not expose sensitive database credentials, internal hosts, or stack traces.
"""
import logging

from django.conf import settings
from django.db import DatabaseError, connection
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission, IsActiveAuthenticated

from .pro_mail import get_pro_mail_status, send_pro_mail

logger = logging.getLogger(__name__)


class ProMailIntegrationAPIView(APIView):
    """Inspect or test the Pro Mail dependency (`GET / POST /api/v1/integrations/pro-mail/`)."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "users.manage"

    def get(self, request: Request, *args, **kwargs) -> Response:
        return Response({"status": "ok", "pro_mail": get_pro_mail_status()}, status=status.HTTP_200_OK)

    def post(self, request: Request, *args, **kwargs) -> Response:
        to_email = str(request.data.get("to") or getattr(request.user, "email", "") or "").strip()
        if not to_email or "@" not in to_email:
            return Response({"detail": "A valid recipient email address is required."}, status=status.HTTP_400_BAD_REQUEST)
        subject = str(request.data.get("subject") or "Adarsh Pro Office — Pro Mail Test").strip()[:200]
        body_text = str(request.data.get("body_text") or "Test message from Adarsh Pro Office via Pro Mail.").strip()
        result = send_pro_mail(to_emails=[to_email], subject=subject, body_text=body_text)
        return Response(result, status=status.HTTP_200_OK if result.get("sent") else status.HTTP_502_BAD_GATEWAY)


class HealthCheckAPIView(APIView):
    """Public health check endpoint (`GET /api/v1/health/`)."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request: Request, *args, **kwargs) -> Response:
        db_status = "connected"
        overall_status = "healthy"
        http_status = status.HTTP_200_OK

        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1;")
                row = cursor.fetchone()
                if not row or row[0] != 1:
                    raise DatabaseError("Unexpected result from health query.")
        except Exception:
            logger.warning("Database health check failed.")
            db_status = "unavailable"
            overall_status = "degraded"
            http_status = status.HTTP_503_SERVICE_UNAVAILABLE

        local_now = timezone.localtime(timezone.now())

        return Response(
            {
                "status": overall_status,
                "service": "pro-office-api",
                "version": getattr(settings, "APP_VERSION", "1.0.0-phase1"),
                "timezone": settings.TIME_ZONE,
                "checks": {
                    "application": "up",
                    "database": db_status,
                },
                "timestamp": local_now.isoformat(),
            },
            status=http_status,
        )
