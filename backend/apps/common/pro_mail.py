"""Adarsh Pro Mail client for Pro Office (Transactional API + SMTP fallback)."""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any

from django.conf import settings
from django.core.mail import send_mail

logger = logging.getLogger(__name__)


def get_pro_mail_status() -> dict[str, Any]:
    """Return non-secret diagnostics for the Pro Mail integration."""
    api_url = (getattr(settings, "PRO_MAIL_API_URL", "") or "").strip()
    webhook_secret = (getattr(settings, "PRO_MAIL_WEBHOOK_SECRET", "") or "").strip()
    smtp_host = (getattr(settings, "EMAIL_HOST", "") or "").strip()
    smtp_user = (getattr(settings, "EMAIL_HOST_USER", "") or "").strip()
    return {
        "pro_mail_api_url": api_url,
        "transactional_webhook_configured": bool(api_url and webhook_secret),
        "smtp_host": smtp_host,
        "smtp_port": getattr(settings, "EMAIL_PORT", 587),
        "smtp_configured": bool(smtp_host and smtp_user),
        "default_from_email": getattr(settings, "DEFAULT_FROM_EMAIL", ""),
    }


def send_pro_mail(
    *,
    to_emails: list[str],
    subject: str,
    body_text: str,
    body_html: str = "",
    mailbox_email: str | None = None,
    contact_sync: dict[str, Any] | None = None,
    timeout: int = 8,
) -> dict[str, Any]:
    """
    Send transactional email via Adarsh Pro Mail webhook when configured,
    falling back to Django SMTP (mail.adarshbhopal.in) otherwise.
    """
    recipients = [str(e).strip().lower() for e in to_emails if str(e).strip() and "@" in str(e)]
    if not recipients or not subject.strip() or not (body_text.strip() or body_html.strip()):
        return {"sent": False, "channel": "none", "error": "Missing recipient, subject, or body."}

    api_url = (getattr(settings, "PRO_MAIL_API_URL", "") or "").strip().rstrip("/")
    secret = (getattr(settings, "PRO_MAIL_WEBHOOK_SECRET", "") or "").strip()
    sender_mailbox = (
        (mailbox_email or "").strip().lower()
        or (getattr(settings, "PRO_MAIL_NOREPLY_EMAIL", "") or "").strip().lower()
        or "noreply@adarshbhopal.in"
    )

    if api_url and secret:
        endpoint = f"{api_url}/api/v1/panel/mail/transactional/send/"
        payload: dict[str, Any] = {
            "to": recipients,
            "subject": subject.strip(),
            "body_text": body_text,
            "mailbox_email": sender_mailbox,
        }
        if body_html:
            payload["body_html"] = body_html
        if contact_sync:
            payload["contact_sync"] = contact_sync

        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-Adarsh-Mail-Secret": secret,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                data = json.loads(raw) if raw else {}
                return {
                    "sent": bool(data.get("success", resp.status in (200, 201, 202))),
                    "channel": "pro_mail_api",
                    "response": data,
                }
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
            logger.warning("Pro Mail webhook send failed, falling back to SMTP: %s", exc)

    try:
        count = send_mail(
            subject=subject.strip(),
            message=body_text,
            from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@adarshbhopal.in"),
            recipient_list=recipients,
            html_message=body_html or None,
            fail_silently=False,
        )
        return {"sent": count > 0, "channel": "smtp"}
    except Exception as exc:
        logger.warning("SMTP send_mail fallback failed: %s", exc)
        return {"sent": False, "channel": "smtp", "error": str(exc)}


def notify_user_created(user) -> dict[str, Any]:
    """Send welcome email + sync staff contact to Pro Mail when a Pro Office user with email is created."""
    email = (getattr(user, "email", "") or "").strip()
    if not email:
        return {"sent": False, "channel": "skipped", "reason": "no_email"}

    full_name = (getattr(user, "full_name", "") or getattr(user, "username", "")).strip()
    role_label = getattr(user, "role_label", getattr(user, "role", "Staff"))
    subject = "Welcome to Adarsh Pro Office"
    body_text = (
        f"Hello {full_name},\n\n"
        f"Your Adarsh Pro Office account ({user.username}, role: {role_label}) has been created.\n"
        "You can sign in using the username and password provided by your administrator.\n\n"
        "Regards,\nAdarsh ID Cards Operations"
    )
    return send_pro_mail(
        to_emails=[email],
        subject=subject,
        body_text=body_text,
        contact_sync={
            "name": full_name,
            "email": email,
            "group": "team",
            "source": "pro_office",
        },
    )
