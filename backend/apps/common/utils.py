"""Shared utility helpers for Pro Office backend apps."""
from datetime import date

from django.utils import timezone


def local_today() -> date:
    """Return the current date in the configured business timezone (Asia/Kolkata)."""
    return timezone.localdate()


def collapse_whitespace(raw: str) -> str:
    """Trim leading/trailing whitespace and collapse internal runs to single spaces."""
    if not raw:
        return ""
    return " ".join(str(raw).strip().split())


def normalize_lookup_text(raw: str) -> str:
    """Normalize text for case- and whitespace-insensitive duplicate detection."""
    return collapse_whitespace(raw).lower()
