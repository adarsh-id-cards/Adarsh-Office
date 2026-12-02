"""Service layer for recording audit log events consistently."""
import ipaddress
from typing import Any

from django.http import HttpRequest

from .models import AuditLog


def _sanitize_text(value: str, max_length: int) -> str:
    """Strip NUL bytes and safely truncate strings for database fields."""
    cleaned = (value or "").replace("\x00", "")
    if len(cleaned) <= max_length:
        return cleaned
    return f"{cleaned[: max_length - 3]}..."


def get_client_ip(request: HttpRequest | None) -> str | None:
    """Extract and validate client IP address from request headers safely."""
    if request is None:
        return None
    raw_candidates: list[str] = []
    x_forwarded_for = request.META.get("HTTP_X_FORWARDED_FOR")
    if x_forwarded_for:
        raw_candidates.append(x_forwarded_for.split(",")[0].strip())
    remote_addr = request.META.get("REMOTE_ADDR")
    if remote_addr:
        raw_candidates.append(str(remote_addr).strip())

    for candidate in raw_candidates:
        if not candidate:
            continue
        try:
            return str(ipaddress.ip_address(candidate))
        except ValueError:
            continue
    return None


def get_user_agent(request: HttpRequest | None) -> str:
    """Extract and truncate client user-agent header."""
    if request is None:
        return ""
    return _sanitize_text(request.META.get("HTTP_USER_AGENT") or "", 255)


def record_audit_log(
    *,
    action: str,
    module: str,
    summary: str,
    actor: Any = None,
    actor_username: str = "",
    target_type: str = "",
    target_id: str = "",
    metadata: dict[str, Any] | None = None,
    request: HttpRequest | None = None,
) -> AuditLog:
    """Persist an AuditLog entry with actor snapshot and request metadata."""
    resolved_actor = actor if (actor is not None and getattr(actor, "is_authenticated", False)) else None
    resolved_username = actor_username
    resolved_role = ""

    if resolved_actor is not None:
        resolved_username = resolved_username or getattr(resolved_actor, "username", "")
        resolved_role = getattr(resolved_actor, "role", "")

    return AuditLog.objects.create(
        actor=resolved_actor,
        actor_username=_sanitize_text(str(resolved_username), 150),
        actor_role=_sanitize_text(str(resolved_role), 40),
        action=_sanitize_text(str(action), 80),
        module=_sanitize_text(str(module), 60),
        target_type=_sanitize_text(str(target_type), 80),
        target_id=_sanitize_text(str(target_id), 64) if target_id else "",
        summary=_sanitize_text(str(summary), 255),
        metadata=metadata or {},
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
    )
