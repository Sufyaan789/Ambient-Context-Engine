from __future__ import annotations

import asyncio
import hmac
import json
import time
from collections import deque
from collections.abc import Callable
from typing import Any

from fastapi import Depends, HTTPException, Request, status

from app.config import Settings


class SlidingWindowRateLimiter:
    def __init__(self, window_seconds: int = 60) -> None:
        self._window_seconds = max(1, window_seconds)
        self._events: dict[str, deque[float]] = {}
        self._lock = asyncio.Lock()

    async def check(self, key: str, limit: int) -> tuple[bool, int]:
        if limit <= 0:
            return False, self._window_seconds

        now = time.monotonic()
        cutoff = now - self._window_seconds

        async with self._lock:
            bucket = self._events.get(key)
            if bucket is None:
                bucket = deque()
                self._events[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                retry_after = max(1, int(self._window_seconds - (now - bucket[0])) + 1)
                return False, retry_after

            bucket.append(now)
            return True, 0


def _get_app_settings_from_request(request: Request) -> Settings:
    return request.app.state.settings


async def require_auth(
    request: Request,
    settings: Settings = Depends(_get_app_settings_from_request),
) -> None:
    if not settings.auth_enabled:
        return

    expected = settings.api_auth_token.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Server authentication is enabled but not configured.",
        )

    auth_header = request.headers.get("Authorization", "")
    scheme, _, token = auth_header.partition(" ")
    provided = token.strip()

    if scheme.lower() != "bearer" or not provided:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or malformed Bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not hmac.compare_digest(
        provided.encode("utf-8"),
        expected.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid API bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _extract_client_id(request: Request, settings: Settings) -> str:
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("X-Forwarded-For", "")
        if forwarded:
            first_ip = forwarded.split(",", 1)[0].strip()
            if first_ip:
                return first_ip
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def create_rate_limit_dependency(
    *,
    bucket: str,
    limit_selector: Callable[[Settings], int],
) -> Callable[[Request], Any]:
    async def _rate_limit_dep(request: Request) -> None:
        settings: Settings = request.app.state.settings
        limiter: SlidingWindowRateLimiter = request.app.state.rate_limiter
        limit = limit_selector(settings)
        client_id = _extract_client_id(request, settings)
        allowed, retry_after = await limiter.check(f"{bucket}:{client_id}", limit)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Please retry later.",
                headers={"Retry-After": str(retry_after)},
            )

    return _rate_limit_dep


class RequestSizeLimitMiddleware:
    """ASGI middleware rejecting request bodies exceeding max_body_bytes with 413."""

    def __init__(self, app: Any, max_body_bytes: int = 65_536) -> None:
        self.app = app
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        raw_content_length = headers.get(b"content-length")
        if raw_content_length is not None:
            try:
                if int(raw_content_length.decode("latin-1").strip()) > self.max_body_bytes:
                    await self._send_413(send)
                    return
            except ValueError:
                pass

        received_bytes = 0
        exceeded = False

        async def bounded_receive() -> dict[str, Any]:
            nonlocal received_bytes, exceeded
            message = await receive()
            if message.get("type") == "http.request":
                body = message.get("body", b"")
                received_bytes += len(body)
                if received_bytes > self.max_body_bytes:
                    exceeded = True
                    raise _PayloadTooLargeSignal()
            return message

        try:
            await self.app(scope, bounded_receive, send)
        except _PayloadTooLargeSignal:
            if exceeded:
                await self._send_413(send)

    @staticmethod
    async def _send_413(send: Any) -> None:
        payload = json.dumps(
            {"detail": "Request body exceeds maximum allowed size."}
        ).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(payload)).encode("latin-1")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": payload})


class _PayloadTooLargeSignal(Exception):
    pass