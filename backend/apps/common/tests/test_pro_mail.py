"""Tests for Pro Office <-> Pro Mail integration client and endpoint."""
import io
import json
from unittest.mock import MagicMock, patch

import pytest
from django.core import mail as django_mail
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import User, UserRole
from apps.common.pro_mail import send_pro_mail


@pytest.mark.django_db
class TestProMailIntegration:
    def test_send_pro_mail_uses_webhook_when_configured(self) -> None:
        mock_resp = MagicMock()
        mock_resp.status = 201
        mock_resp.read.return_value = json.dumps({"success": True, "message_id": 12}).encode("utf-8")
        mock_resp.__enter__.return_value = mock_resp

        with override_settings(
            PRO_MAIL_API_URL="http://127.0.0.1:8011",
            PRO_MAIL_WEBHOOK_SECRET="shared-secret",
        ):
            with patch("apps.common.pro_mail.urllib.request.urlopen", return_value=mock_resp) as mock_open:
                res = send_pro_mail(
                    to_emails=["ops@adarshidcards.com"],
                    subject="Order Dispatched",
                    body_text="ORD-1001 dispatched.",
                )
        assert res["sent"] is True
        assert res["channel"] == "pro_mail_api"
        req = mock_open.call_args[0][0]
        assert req.full_url == "http://127.0.0.1:8011/api/v1/panel/mail/transactional/send/"
        assert req.get_header("X-adarsh-mail-secret") == "shared-secret"
        sent_payload = json.loads(req.data.decode("utf-8"))
        assert sent_payload["mailbox_email"] == "noreply@adarshbhopal.in"

    def test_send_pro_mail_falls_back_to_smtp_when_webhook_unconfigured(self) -> None:
        with override_settings(
            EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
            PRO_MAIL_API_URL="",
            PRO_MAIL_WEBHOOK_SECRET="",
        ):
            django_mail.outbox = []
            res = send_pro_mail(
                to_emails=["staff@adarshidcards.com"],
                subject="Fallback Test",
                body_text="Hello via SMTP fallback.",
            )
            assert res["sent"] is True
            assert res["channel"] == "smtp"
            assert len(django_mail.outbox) == 1

    def test_pro_mail_integration_endpoint_requires_owner_admin_and_returns_status(self) -> None:
        admin = User.objects.create_user(
            username="owner_mail_test",
            email="owner@adarshidcards.com",
            full_name="Owner Admin",
            role=UserRole.OWNER_ADMIN,
            password="StrongPassword#2026",
        )
        client = APIClient()
        client.force_authenticate(user=admin)
        url = reverse("v1:pro-mail-integration")
        res = client.get(url)
        assert res.status_code == status.HTTP_200_OK
        assert res.json()["pro_mail"]["smtp_host"] == "mail.adarshbhopal.in"
