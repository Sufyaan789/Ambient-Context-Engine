from datetime import datetime

from fastapi.testclient import TestClient

from app.models.memory import ExtractedMemoryCandidate
from app.services.llm_service import LLMInvocationError, LLMService
from tests.conftest import FakeLLMService


def test_ingest_ignores_empty_llm_response(
    client: TestClient,
    fake_llm: FakeLLMService,
) -> None:
    response = client.post(
        "/ingest",
        json={
            "user_prompt": "Hello!",
            "llm_response": "   ",
            "source_url": "https://chatgpt.com/",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ignored_empty"
    assert body["facts_stored"] == []
    assert body["memories_stored"] == []
    assert fake_llm.extract_calls == []


def test_ingest_stores_structured_memories_and_infers_platform(
    client: TestClient,
    fake_llm: FakeLLMService,
) -> None:
    fake_llm.extracted = [
        ExtractedMemoryCandidate(
            content="The user prefers C++ for DSA solutions.",
            category="coding_preference",
            confidence=0.95,
        ),
        ExtractedMemoryCandidate(
            content="The user is building Ambient Context Engine with FastAPI and WXT.",
            category="ongoing_project",
            confidence=0.92,
        ),
    ]

    response = client.post(
        "/ingest",
        json={
            "user_prompt": "Always write DSA examples in C++. I'm working on ACE with FastAPI + WXT.",
            "llm_response": "Got it, I'll use C++ for DSA and keep your FastAPI + WXT stack in mind.",
            "source_url": "https://chatgpt.com/c/12345",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "success"
    assert body["facts_stored"] == [
        "The user prefers C++ for DSA solutions.",
        "The user is building Ambient Context Engine with FastAPI and WXT.",
    ]
    assert len(body["memories_stored"]) == 2

    first = body["memories_stored"][0]
    assert first["category"] == "coding_preference"
    assert first["source_platform"] == "chatgpt"
    assert first["source_url"] == "https://chatgpt.com/c/12345"
    assert first["confidence"] == 0.95
    datetime.fromisoformat(first["created_at"])

    # Verify persisted via GET /memories
    listed = client.get("/memories").json()
    assert listed["total"] == 2
    assert {item["category"] for item in listed["memories"]} == {
        "coding_preference",
        "ongoing_project",
    }


def test_ingest_filters_low_confidence_and_duplicates(
    client: TestClient,
    fake_llm: FakeLLMService,
) -> None:
    fake_llm.extracted = [
        ExtractedMemoryCandidate(
            content="The user uses pytest with httpx for backend testing.",
            category="tool",
            confidence=0.91,
        ),
        ExtractedMemoryCandidate(
            content="The user uses pytest with httpx for backend testing.",
            category="tool",
            confidence=0.90,
        ),
        ExtractedMemoryCandidate(
            content="The user might like dark mode.",
            category="user_preference",
            confidence=0.40,
        ),
    ]

    first_res = client.post(
        "/ingest",
        json={
            "user_prompt": "Run backend tests using pytest and httpx.",
            "llm_response": "Here is the pytest command.",
            "source_url": "https://claude.ai/chat/abc",
        },
    )
    assert first_res.status_code == 200
    first_body = first_res.json()
    assert first_body["status"] == "success"
    assert len(first_body["memories_stored"]) == 1
    assert first_body["memories_stored"][0]["source_platform"] == "claude"
    assert first_body["skipped_duplicates"] == 1
    assert first_body["skipped_low_confidence"] == 1

    # Re-ingesting the same fact should be caught by DB deduplication
    fake_llm.extracted = [
        ExtractedMemoryCandidate(
            content="The user uses pytest with httpx for backend testing.",
            category="tool",
            confidence=0.93,
        )
    ]
    second_res = client.post(
        "/ingest",
        json={
            "user_prompt": "Same stack note.",
            "llm_response": "Understood.",
            "source_url": "https://gemini.google.com/app/xyz",
        },
    )
    assert second_res.status_code == 200
    second_body = second_res.json()
    assert second_body["status"] == "no_high_value_facts"
    assert second_body["facts_stored"] == []
    assert second_body["skipped_duplicates"] == 1


def test_parse_extracted_memories_handles_think_tags_fences_and_aliases() -> None:
    raw = """<think>Analyzing conversation...</think>
```json
{
  "memories": [
    {
      "content": "The user prefers strict TypeScript interfaces.",
      "category": "code_preference",
      "confidence": 0.88
    },
    {
      "content": "Invalid confidence should be dropped.",
      "category": "tool",
      "confidence": 1.8
    },
    {
      "content": "   ",
      "category": "context",
      "confidence": 0.9
    }
  ]
}
```"""
    parsed = LLMService.parse_extracted_memories(raw)
    assert len(parsed) == 1
    assert parsed[0].content == "The user prefers strict TypeScript interfaces."
    assert parsed[0].category == "coding_preference"
    assert parsed[0].confidence == 0.88


def test_manual_memory_crud_and_legacy_source_compatibility(client: TestClient) -> None:
    # Legacy payload with `source` still works cleanly
    create_res = client.post(
        "/memories",
        json={
            "content": "Always include namespace std in C++ examples.",
            "source": "manual",
            "category": "coding_convention",
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["category"] == "coding_convention"
    assert created["source_platform"] == "manual"
    assert created["confidence"] == 1.0
    memory_id = created["id"]

    delete_res = client.delete(f"/memories/{memory_id}")
    assert delete_res.status_code == 200
    assert delete_res.json() == {"deleted_id": memory_id, "status": "deleted"}

    missing_res = client.delete(f"/memories/{memory_id}")
    assert missing_res.status_code == 404


def test_ingest_maps_llm_errors_to_502_and_503(
    client: TestClient,
    fake_llm: FakeLLMService,
) -> None:
    fake_llm.raise_on_extract = LLMInvocationError("Groq timeout")
    res_502 = client.post(
        "/ingest",
        json={
            "user_prompt": "Test",
            "llm_response": "Substantive answer",
            "source_url": "https://chatgpt.com/",
        },
    )
    assert res_502.status_code == 502

    fake_llm.raise_on_extract = None
    fake_llm._configured = False
    res_503 = client.post(
        "/ingest",
        json={
            "user_prompt": "Test",
            "llm_response": "Substantive answer",
            "source_url": "https://chatgpt.com/",
        },
    )
    assert res_503.status_code == 503