from __future__ import annotations

from collections.abc import Sequence
import uuid

import chromadb
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.database import VectorDatabase
from app.main import create_app
from app.models.memory import ExtractedMemoryCandidate
from app.models.refine import RefinementMode, RetrievedMemory
from app.services.llm_service import LLMNotConfiguredError


class FakeLLMService:
    def __init__(
        self,
        *,
        configured: bool = True,
        fail_with: Exception | None = None,
        extracted_candidates: list[ExtractedMemoryCandidate] | None = None,
        model: str = "fake-groq-model",
    ) -> None:
        self._configured = configured
        self.fail_with = fail_with
        self.raise_on_extract: Exception | None = None
        self.raise_on_refine: Exception | None = None
        self.extracted: list[ExtractedMemoryCandidate] = (
            list(extracted_candidates) if extracted_candidates is not None else []
        )
        self.extract_calls: list[tuple[str, str]] = []
        self.refine_calls: list[dict[str, object]] = []
        self.last_refine_call: dict[str, object] | None = None
        self._model = model

    @property
    def is_configured(self) -> bool:
        return self._configured

    @is_configured.setter
    def is_configured(self, value: bool) -> None:
        self._configured = value

    @property
    def model(self) -> str:
        return self._model

    async def extract_memories(
        self,
        user_prompt: str,
        llm_response: str,
    ) -> list[ExtractedMemoryCandidate]:
        self.extract_calls.append((user_prompt, llm_response))
        if self.raise_on_extract is not None:
            raise self.raise_on_extract
        if not self._configured:
            raise LLMNotConfiguredError("GROQ_API_KEY is not configured.")
        if self.fail_with is not None:
            raise self.fail_with
        return list(self.extracted)

    async def refine_prompt(
        self,
        raw_prompt: str,
        retrieved_context: Sequence[RetrievedMemory | str],
        *,
        mode: RefinementMode = "balanced",
    ) -> str:
        if self.raise_on_refine is not None:
            raise self.raise_on_refine
        if not self._configured:
            raise LLMNotConfiguredError("GROQ_API_KEY is not configured.")
        if self.fail_with is not None:
            raise self.fail_with

        context_strings = [
            item.content if isinstance(item, RetrievedMemory) else str(item)
            for item in retrieved_context
        ]
        call_info: dict[str, object] = {
            "raw_prompt": raw_prompt,
            "retrieved_context": list(retrieved_context),
            "mode": mode,
        }
        self.last_refine_call = call_info
        self.refine_calls.append(call_info)

        if not context_strings:
            return f"[{mode}] Refined: {raw_prompt}"
        return (
            f"[{mode}] Refined ({len(context_strings)} ctx): "
            f"{raw_prompt} | {' ; '.join(context_strings)}"
        )


@pytest.fixture
def test_settings() -> Settings:
    return Settings(
        app_env="test",
        groq_api_key="test-key",
        chroma_collection_name=f"test_memories_{uuid.uuid4().hex}",
        retrieval_top_k=5,
        retrieval_max_distance=None,
        retrieval_min_relevance_score=0.25,
        retrieval_personal_min_relevance_score=0.50,
        retrieval_max_context_chars=1800,
        default_refine_mode="balanced",
    )


@pytest.fixture
def test_database(test_settings: Settings) -> VectorDatabase:
    client = chromadb.EphemeralClient()
    return VectorDatabase(
        settings=test_settings,
        client=client,
        collection_name=test_settings.chroma_collection_name,
    )


@pytest.fixture
def fake_llm() -> FakeLLMService:
    return FakeLLMService()


@pytest.fixture
def client(
    test_settings: Settings,
    test_database: VectorDatabase,
    fake_llm: FakeLLMService,
) -> TestClient:
    app = create_app(
        settings=test_settings,
        database=test_database,
        llm_service=fake_llm,
    )
    with TestClient(app) as test_client:
        yield test_client