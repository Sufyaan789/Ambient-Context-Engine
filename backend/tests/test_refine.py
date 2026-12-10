from __future__ import annotations

from datetime import datetime, timedelta, timezone
import uuid

import chromadb
from fastapi.testclient import TestClient

from app.config import Settings
from app.database import VectorDatabase
from app.main import create_app
from app.models.memory import StructuredMemory
from app.services.llm_service import LLMInvocationError, LLMService
from app.services.retrieval_service import (
    RetrievalService,
    distance_to_relevance_score,
)
from tests.conftest import FakeLLMService


def _make_memory(
    content: str,
    *,
    category: str = "tech_stack",
    source_platform: str = "chatgpt",
    confidence: float = 0.9,
    created_at: str | None = None,
) -> StructuredMemory:
    return StructuredMemory(
        content=content,
        category=category,
        source_platform=source_platform,
        source_url="https://chatgpt.com/c/test",
        confidence=confidence,
        created_at=created_at or datetime.now(timezone.utc).isoformat(),
    )


def test_distance_to_relevance_score_metrics() -> None:
    assert distance_to_relevance_score(0.0, "l2") == 1.0
    assert distance_to_relevance_score(1.0, "l2") == 0.5
    assert distance_to_relevance_score(2.0, "l2") == 0.0
    assert distance_to_relevance_score(3.0, "l2") == 0.0

    assert distance_to_relevance_score(0.0, "cosine") == 1.0
    assert distance_to_relevance_score(0.25, "cosine") == 0.75
    assert distance_to_relevance_score(1.4, "cosine") == 0.0


def test_refine_empty_database_sets_fallback_used(
    client: TestClient,
    fake_llm: FakeLLMService,
) -> None:
    response = client.post("/refine", json={"prompt": "Build a REST API for tasks."})
    assert response.status_code == 200
    body = response.json()

    assert body["original_prompt"] == "Build a REST API for tasks."
    assert body["mode"] == "balanced"
    assert body["retrieved_memories"] == []
    assert body["memories_used"] == 0
    assert body["retrieved_context"] == []
    assert body["fallback_used"] is True
    assert "[balanced]" in body["optimized_prompt"]
    assert fake_llm.last_refine_call is not None
    assert fake_llm.last_refine_call["mode"] == "balanced"


def test_refine_returns_structured_memories_and_filters_irrelevant(
    client: TestClient,
    test_database: VectorDatabase,
) -> None:
    test_database.add_memory(
        _make_memory(
            "The backend project uses Python FastAPI with Pydantic v2.",
            category="tech_stack",
            source_platform="chatgpt",
            confidence=0.95,
        )
    )
    test_database.add_memory(
        _make_memory(
            "I enjoy gardening and growing heirloom tomatoes on weekends.",
            category="general",
            source_platform="claude",
            confidence=0.85,
        )
    )

    response = client.post(
        "/refine",
        json={"prompt": "Build a backend API endpoint for my project.", "mode": "detailed"},
    )
    assert response.status_code == 200
    body = response.json()

    assert body["mode"] == "detailed"
    assert body["fallback_used"] is False
    assert body["memories_used"] == 1
    assert len(body["retrieved_memories"]) == 1
    assert body["retrieved_context"] == [
        "The backend project uses Python FastAPI with Pydantic v2."
    ]

    mem = body["retrieved_memories"][0]
    assert mem["category"] == "tech_stack"
    assert mem["source_platform"] == "chatgpt"
    assert 0.25 <= mem["relevance_score"] <= 1.0


def test_refine_category_filter_and_mode_override(
    client: TestClient,
    test_database: VectorDatabase,
) -> None:
    test_database.add_memory(
        _make_memory(
            "The backend API uses FastAPI and Uvicorn.",
            category="tech_stack",
            source_platform="chatgpt",
        )
    )
    test_database.add_memory(
        _make_memory(
            "Always write pytest unit tests for new backend endpoints.",
            category="coding_convention",
            source_platform="claude",
        )
    )

    response = client.post(
        "/refine",
        json={
            "prompt": "Add a new backend endpoint.",
            "mode": "minimal",
            "categories": ["coding_convention"],
        },
    )
    assert response.status_code == 200
    body = response.json()

    assert body["mode"] == "minimal"
    assert body["memories_used"] == 1
    assert body["retrieved_memories"][0]["category"] == "coding_convention"
    assert "pytest" in body["retrieved_memories"][0]["content"]


def test_retrieval_excludes_outdated_and_superseded_memories(
    test_settings: Settings,
    test_database: VectorDatabase,
) -> None:
    # Insert active memory normally
    active = test_database.add_memory(
        _make_memory("Backend uses FastAPI with Python 3.14.", category="tech_stack")
    )
    # Insert outdated and superseded records directly with lifecycle metadata
    test_database.collection.add(
        ids=["outdated_1", "superseded_1"],
        documents=[
            "Backend uses Flask with Python 3.9.",
            "Backend uses Django REST Framework.",
        ],
        metadatas=[
            {
                "category": "tech_stack",
                "source_platform": "chatgpt",
                "source_url": "",
                "confidence": 0.9,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "status": "outdated",
            },
            {
                "category": "tech_stack",
                "source_platform": "claude",
                "source_url": "",
                "confidence": 0.9,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "status": "active",
                "superseded_by": active.id,
            },
        ],
    )

    service = RetrievalService(test_database, test_settings)
    results = service.retrieve_memories("Write a backend endpoint for my Python project.")

    ids = [m.id for m in results]
    assert active.id in ids
    assert "outdated_1" not in ids
    assert "superseded_1" not in ids


def test_retrieval_deduplicates_and_resolves_conflicts_in_favor_of_newer() -> None:
    settings = Settings(
        app_env="test",
        groq_api_key="test-key",
        chroma_collection_name=f"conflict_test_{uuid.uuid4().hex}",
        retrieval_min_relevance_score=0.1,
    )
    db = VectorDatabase(
        settings=settings,
        client=chromadb.EphemeralClient(),
        collection_name=settings.chroma_collection_name,
    )

    older = (datetime.now(timezone.utc) - timedelta(days=120)).isoformat()
    newer = datetime.now(timezone.utc).isoformat()

    # Contradictory database choices in the same category
    db.add_memory(
        _make_memory(
            "The project backend database is MongoDB.",
            category="tech_stack",
            confidence=0.85,
            created_at=older,
        )
    )
    db.add_memory(
        _make_memory(
            "The project backend database is PostgreSQL.",
            category="tech_stack",
            confidence=0.90,
            created_at=newer,
        )
    )
    # Near-duplicate of the PostgreSQL memory
    db.add_memory(
        _make_memory(
            "Our project backend database uses PostgreSQL.",
            category="tech_stack",
            confidence=0.80,
            created_at=newer,
        )
    )

    service = RetrievalService(db, settings)
    results = service.retrieve_memories("Design the backend database schema for my project.")

    contents = [m.content for m in results]
    assert len(contents) == 1
    assert "PostgreSQL" in contents[0]
    assert all("MongoDB" not in c for c in contents)


def test_retrieval_enforces_context_char_budget() -> None:
    settings = Settings(
        app_env="test",
        groq_api_key="test-key",
        chroma_collection_name=f"budget_test_{uuid.uuid4().hex}",
        retrieval_min_relevance_score=0.1,
        retrieval_max_context_chars=130,
    )
    db = VectorDatabase(
        settings=settings,
        client=chromadb.EphemeralClient(),
        collection_name=settings.chroma_collection_name,
    )

    db.add_memory(
        _make_memory(
            "Backend uses FastAPI with Python and Uvicorn.",
            category="tech_stack",
        )
    )
    db.add_memory(
        _make_memory(
            "API validation uses Pydantic v2 models with strict schema checks.",
            category="coding_convention",
        )
    )
    db.add_memory(
        _make_memory(
            "Automated backend tests run with pytest and httpx TestClient.",
            category="tool",
        )
    )

    service = RetrievalService(db, settings)
    results = service.retrieve_memories("Build and test a FastAPI backend endpoint.", top_k=5)

    assert 1 <= len(results) < 3
    total_chars = sum(len(f"- [{m.category} | {m.source_platform}] {m.content}") for m in results)
    assert total_chars <= settings.retrieval_max_context_chars


def test_llm_service_builds_mode_specific_messages() -> None:
    messages = LLMService.build_refine_messages(
        "Build a login endpoint.",
        [
            _make_memory("The project uses FastAPI.").model_dump()
            and "The project uses FastAPI."
        ],
        mode="minimal",
    )
    assert len(messages) == 2
    assert "Mode: MINIMAL." in str(messages[0].content)
    assert "NEVER answer the user's question" in str(messages[0].content)
    assert "The project uses FastAPI." in str(messages[1].content)


def test_refine_maps_llm_errors_to_503_and_502(
    test_settings: Settings,
    test_database: VectorDatabase,
) -> None:
    app_503 = create_app(
        settings=test_settings,
        database=test_database,
        llm_service=FakeLLMService(configured=False),
    )
    with TestClient(app_503) as unconfigured_client:
        res_503 = unconfigured_client.post("/refine", json={"prompt": "Write a SQL query."})
        assert res_503.status_code == 503

    app_502 = create_app(
        settings=test_settings,
        database=test_database,
        llm_service=FakeLLMService(fail_with=LLMInvocationError("upstream failure")),
    )
    with TestClient(app_502) as failing_client:
        res_502 = failing_client.post("/refine", json={"prompt": "Write a SQL query."})
        assert res_502.status_code == 502