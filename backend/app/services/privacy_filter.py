from __future__ import annotations

import re
from urllib.parse import urlsplit, urlunsplit

_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("pem_private_key", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")),
    ("groq_api_key", re.compile(r"\bgsk_[A-Za-z0-9_-]{16,}\b")),
    ("anthropic_api_key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{16,}\b")),
    ("openai_api_key", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b")),
    ("aws_access_key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("github_token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z\-_]{25,}\b")),
    ("stripe_api_key", re.compile(r"\b[sr]k_(?:live|test)_[0-9a-zA-Z]{16,}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{10,}\b")),
    ("jwt_token", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b")),
    ("bearer_token", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-]{16,}")),
    (
        "database_uri_with_password",
        re.compile(
            r"(?i)\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)://[^:\s/@]+:[^@\s/]+@"
        ),
    ),
    (
        "credential_assignment",
        re.compile(
            r"""(?i)\b(?:password|passwd|secret_key|api_key|apikey|access_token|auth_token)\s*[:=]\s*['"]?[A-Za-z0-9._\-/+=]{8,}['"]?"""
        ),
    ),
)


def detect_secret_types(text: str) -> list[str]:
    """Return rule names for any credential or secret patterns found in text."""
    if not text:
        return []
    return [name for name, pattern in _SECRET_PATTERNS if pattern.search(text)]


def contains_sensitive_secret(text: str) -> bool:
    """Return True if text contains any detected credential or secret."""
    return bool(detect_secret_types(text))


def sanitize_source_url(raw_url: str | None) -> str:
    """Strip query strings, fragments, and embedded URL credentials."""
    if not raw_url:
        return ""
    cleaned = raw_url.strip()
    if not cleaned:
        return ""

    try:
        parts = urlsplit(cleaned)
    except ValueError:
        return cleaned.split("?", 1)[0].split("#", 1)[0]

    if not parts.scheme or not parts.hostname:
        return cleaned.split("?", 1)[0].split("#", 1)[0]

    host = parts.hostname
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = f"{host}:{parts.port}" if parts.port else host

    return urlunsplit((parts.scheme.lower(), netloc, parts.path, "", ""))