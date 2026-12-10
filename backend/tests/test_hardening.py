from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone

import chromadb
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.database import DatabaseError, VectorDatabase
from app.logging_config import SecretRedactionFilter
from app.main import create_app
from app.models.memory import ExtractedMemoryCandidate, StructuredMemory
from app.services.llm_service import LLMRateLimitError, LLMTimeoutError


class StubLLMService:
    def __init__(
        self,
        *,
        extracted: list[ExtractedMemoryCandidate] | None = None,
        refine_result: str = "Refined prompt",
        raise_on_refine: Exception | None = None,
    ) -> None:
        self.model = "qwen/qwen3.8-27b"
        self.is_configured = True
        self._extracted = extracted or []
        self._refine_result = refine_result
        self._raise_on_refine = raise_on_refine

    async def extract_memories(
        self, user_prompt: str, llm_response: str
    ) -> list[ExtractedMemoryCandidate]:
        return list(self._extracted)

    async def refine_prompt(
        self, raw_prompt: str, retrieved_context: object, mode: str = "balanced"
    ) -> str:
        if self._raise_on_refine is not None:
            raise self._raise_on_refine
        return self._refine_result


def _make_test_db(settings: Settings) -> VectorDatabase:
    client = chromadb.EphemeralClient()
    return VectorDatabase(
        settings=settings,
        client=client,
        collection_name=f"test_hardening_{uuid.uuid4().hex[:8]}",
    )


def test_secret_blocking_on_ingest() -> None:
    settings = Settings(_env_file=None, app_env="development", auth_enabled=False)
    db = _make_test_db(settings)
    secret_candidate = ExtractedMemoryCandidate(
        content="Use Groq key gsk_1234567890abcdefghijklmnop for requests",
        category="project_context",
        confidence=0.95,
    )
    safe_candidate = ExtractedMemoryCandidate(
        content="Prefers FastAPI with Pydantic v2 for Python APIs",
        category="tech_stack",
        confidence=0.92,
    )
    app = create_app(
        settings=settings,
        database=db,
        llm_service=StubLLMService(extracted=[secret_candidate, safe_candidate]),
    )

    with TestClient(app) as client:
        response = client.post(
            "/ingest",
            json={
                "user_prompt": "Save my setup",
                "llm_response": "Noted your FastAPI setup.",
                "source_url": "https://chatgpt.com/c/abc123?token=secret_query#frag",
            },
        )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "success"
    assert body["facts_stored"] == [safe_candidate.content]
    assert body["skipped_sensitive"] == 1
    assert len(body["memories_stored"]) == 1
    assert body["memories_stored"][0]["content"] == safe_candidate.content
    assert body["memories_stored"][0]["source_url"] == "https://chatgpt.com/c/abc123"


def test_secret_blocking_on_manual_create_and_patch_never_echoes_secret() -> None:
    settings = Settings(_env_file=None, app_env="development", auth_enabled=False)
    db = _make_test_db(settings)
    app = create_app(settings=settings, database=db, llm_service=StubLLMService())

    leaked_secret = "sk-proj-abcdefghijklmnopqrstuvwxyz123456"

    with TestClient(app) as client:
        create_bad = client.post(
            "/memories",
            json={"content": f"My OpenAI key is {leaked_secret}", "category": "general"},
        )
        assert create_bad.status_code == 422
        assert leaked_secret not in create_bad.text

        create_ok = client.post(
            "/memories",
            json={
                "content": "Uses React 19 with WXT for browser extensions",
                "category": "tech_stack",
                "source_url": "https://claude.ai/chat/123?utm_source=test#top",
            },
        )
        assert create_ok.status_code == 201
        memory_id = create_ok.json()["id"]
        assert create_ok.json()["source_url"] == "https://claude.ai/chat/123"

        db_uri_secret = "postgresql://admin:SuperSecretPass99@db.internal:5432/app"
        patch_bad = client.patch(
            f"/memories/{memory_id}",
            json={"content": f"Connect via {db_uri_secret}"},
        )
        assert patch_bad.status_code == 422
        assert "SuperSecretPass99" not in patch_bad.text


def test_retention_pruning_removes_only_expired_memories() -> None:
    settings = Settings(
        _env_file=None,
        app_env="development",
        auth_enabled=False,
        memory_retention_days=30,
    )
    db = _make_test_db(settings)

    old_ts = (datetime.now(timezone.utc) - timedelta(days=45)).isoformat()
    recent_ts = (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()

    old_item = db.add_memory(
        StructuredMemory(
            content="Old memory from 45 days ago",
            category="general",
            created_at=old_ts,
        )
    )
    recent_item = db.add_memory(
        StructuredMemory(
            content="Recent memory from 5 days ago",
            category="general",
            created_at=recent_ts,
        )
    )

    pruned = db.prune_older_than(30)
    assert pruned == 1
    assert db.get_memory(old_item.id) is None
    assert db.get_memory(recent_item.id) is not None


def test_bearer_token_authentication_enforced_when_enabled() -> None:
    token = "a_very_strong_test_token_with_32_plus_chars_12345"
    settings = Settings(
        _env_file=None,
        app_env="development",
        auth_enabled=True,
        api_auth_token=token,
    )
    db = _make_test_db(settings)
    app = create_app(settings=settings, database=db, llm_service=StubLLMService())

    with TestClient(app) as client:
        assert client.get("/health").status_code == 200

        assert client.get("/memories").status_code == 401
        assert client.get("/settings").status_code == 401
        assert client.post("/refine", json={"prompt": "Write a test"}).status_code == 401

        wrong_headers = {"Authorization": "Bearer wrong-token-value"}
        assert client.get("/memories", headers=wrong_headers).status_code == 401

        valid_headers = {"Authorization": f"Bearer {token}"}
        assert client.get("/memories", headers=valid_headers).status_code == 200
        assert client.get("/settings", headers=valid_headers).status_code == 200
        assert (
            client.post(
                "/refine",
                json={"prompt": "Write a test"},
                headers=valid_headers,
            ).status_code
            == 200
        )


def test_rate_limiting_returns_429_with_retry_after() -> None:
    settings = Settings(
        _env_file=None,
        app_env="development",
        auth_enabled=False,
        rate_limit_refine_per_minute=2,
        rate_limit_ingest_per_minute=1,
    )
    db = _make_test_db(settings)
    app = create_app(settings=settings, database=db, llm_service=StubLLMService())

    with TestClient(app) as client:
        assert client.post("/refine", json={"prompt": "Prompt 1"}).status_code == 200
        assert client.post("/refine", json={"prompt": "Prompt 2"}).status_code == 200
        limited_refine = client.post("/refine", json={"prompt": "Prompt 3"})
        assert limited_refine.status_code == 429
        assert "retry-after" in limited_refine.headers
        assert int(limited_refine.headers["retry-after"]) >= 1

        assert (
            client.post(
                "/ingest",
                json={"user_prompt": "hi", "llm_response": "hello", "source_url": ""},
            ).status_code
            == 200
        )
        limited_ingest = client.post(
            "/ingest",
            json={"user_prompt": "hi 2", "llm_response": "hello 2", "source_url": ""},
        )
        assert limited_ingest.status_code == 429
        assert "retry-after" in limited_ingest.headers


def test_request_body_size_limit_returns_413() -> None:
    settings = Settings(
        _env_file=None,
        app_env="development",
        auth_enabled=False,
        max_request_body_bytes=1024,
    )
    db = _make_test_db(settings)
    app = create_app(settings=settings, database=db, llm_service=StubLLMService())

    oversized_prompt = "x" * 2048
    with TestClient(app) as client:
        response = client.post("/refine", json={"prompt": oversized_prompt})

    assert response.status_code == 413
    assert "maximum allowed size" in response.json()["detail"].lower()


def test_production_config_validation_rejects_unsafe_settings() -> None:
    strong_token = "prod_secret_token_with_more_than_32_characters_xyz"

    with pytest.raises(ValidationError, match="ALLOWED_ORIGINS"):
        Settings(
            _env_file=None,
            app_env="production",
            allowed_origins="*",
            auth_enabled=True,
            api_auth_token=strong_token,
            groq_api_key="gsk_test_placeholder_key_value",
        )

    with pytest.raises(ValidationError, match="AUTH_ENABLED"):
        Settings(
            _env_file=None,
            app_env="production",
            allowed_origins="chrome-extension://abcdefghijklmnop",
            auth_enabled=False,
            api_auth_token=strong_token,
            groq_api_key="gsk_test_placeholder_key_value",
        )

    with pytest.raises(ValidationError, match="GROQ_API_KEY"):
        Settings(
            _env_file=None,
            app_env="production",
            allowed_origins="chrome-extension://abcdefghijklmnop",
            auth_enabled=True,
            api_auth_token=strong_token,
            groq_api_key="",
        )

    valid = Settings(
        _env_file=None,
        app_env="production",
        allowed_origins="chrome-extension://abcdefghijklmnop",
        auth_enabled=True,
        api_auth_token=strong_token,
        groq_api_key="gsk_test_placeholder_key_value",
    )
    assert valid.is_production is True


def test_database_error_maps_to_safe_503_without_leaking_internals() -> None:
    settings = Settings(_env_file=None, app_env="development", auth_enabled=False)
    db = _make_test_db(settings)

    def _boom(*args, **kwargs):
        raise DatabaseError("internal sqlite path C:\\secret\\chroma.sqlite3 locked")

    db.list_memories = _boom  # type: ignore[method-assign]
    db.count = _boom  # type: ignore[method-assign]

    app = create_app(settings=settings, database=db, llm_service=StubLLMService())
    with TestClient(app, raise_server_exceptions=False) as client:
        mem_resp = client.get("/memories")
        assert mem_resp.status_code == 503
        assert "sqlite" not in mem_resp.text.lower()
        assert "c:\\secret" not in mem_resp.text.lower()

        health_resp = client.get("/health")
        assert health_resp.status_code == 503
        assert health_resp.json()["status"] == "degraded"


def test_upstream_timeout_and_rate_limit_mapping() -> None:
    settings = Settings(_env_file=None, app_env="development", auth_enabled=False)

    timeout_app = create_app(
        settings=settings,
        database=_make_test_db(settings),
        llm_service=StubLLMService(raise_on_refine=LLMTimeoutError("timed out")),
    )
    with TestClient(timeout_app) as client:
        resp = client.post("/refine", json={"prompt": "Optimize this"})
        assert resp.status_code == 504

    rate_app = create_app(
        settings=settings,
        database=_make_test_db(settings),
        llm_service=StubLLMService(
            raise_on_refine=LLMRateLimitError("upstream 429", retry_after=12)
        ),
    )
    with TestClient(rate_app) as client:
        resp = client.post("/refine", json={"prompt": "Optimize this"})
        assert resp.status_code == 429
        assert resp.headers.get("retry-after") == "12"


def test_log_redaction_filter_masks_secrets() -> None:
    redactor = SecretRedactionFilter()
    record = logging.LogRecord(
        name="app.test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="Authorization: Bearer super_secret_token_987654321 and key gsk_1234567890abcdefghijklmnop",
        args=(),
        exc_info=None,
    )
    assert redactor.filter(record) is True
    assert "super_secret_token_987654321" not in str(record.msg)
    assert "gsk_1234567890abcdefghijklmnop" not in str(record.msg)
    assert "[REDACTED" in str(record.msg)