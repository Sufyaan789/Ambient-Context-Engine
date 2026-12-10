from __future__ import annotations

import inspect
from typing import Any

from fastapi.testclient import TestClient


def test_ingest_rejects_malformed_field_types(client: TestClient) -> None:
    response = client.post(
        "/ingest",
        json={
            "user_prompt": ["not-a-string"],
            "llm_response": 12345,
            "source_url": {"bad": "type"},
        },
    )
    assert response.status_code == 422


def test_ingest_whitespace_user_prompt_with_nonempty_response_is_ignored(
    client: TestClient,
) -> None:
    response = client.post(
        "/ingest",
        json={
            "user_prompt": "   \n\t  ",
            "llm_response": "Here is a detailed assistant explanation.",
            "source_url": "https://chatgpt.com/c/whitespace-check",
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ignored_empty"
    assert payload["facts_stored"] == []
    assert payload["memories_stored"] == []


def test_refine_rejects_invalid_mode(client: TestClient) -> None:
    response = client.post(
        "/refine",
        json={
            "prompt": "Help me structure a FastAPI router.",
            "mode": "ultra",
        },
    )
    assert response.status_code == 422


def test_refine_rejects_blank_prompt(client: TestClient) -> None:
    response = client.post(
        "/refine",
        json={
            "prompt": "   \n\t  ",
            "mode": "balanced",
        },
    )
    assert response.status_code == 422


def test_refine_rejects_prompt_exceeding_max_length(client: TestClient) -> None:
    response = client.post(
        "/refine",
        json={
            "prompt": "a" * 8001,
            "mode": "balanced",
        },
    )
    assert response.status_code == 422


def test_patch_settings_rejects_invalid_mode_and_bounds(client: TestClient) -> None:
    bad_mode = client.patch("/settings", json={"default_refine_mode": "ultra"})
    assert bad_mode.status_code == 422

    bad_top_k = client.patch("/settings", json={"retrieval_top_k": 0})
    assert bad_top_k.status_code == 422

    bad_context_chars = client.patch(
        "/settings",
        json={"retrieval_max_context_chars": 10},
    )
    assert bad_context_chars.status_code == 422

    bad_confidence = client.patch(
        "/settings",
        json={"ingest_min_confidence": 1.5},
    )
    assert bad_confidence.status_code == 422


def test_full_backend_e2e_ingest_retrieve_refine_update_delete(
    client: TestClient,
    monkeypatch: Any,
) -> None:
    llm_service = client.app.state.llm_service
    original_refine = llm_service.refine_prompt
    captured_calls: list[tuple[tuple[Any, ...], dict[str, Any]]] = []

    async def spy_refine(*args: Any, **kwargs: Any) -> Any:
        captured_calls.append((args, kwargs))
        result = original_refine(*args, **kwargs)
        if inspect.isawaitable(result):
            return await result
        return result

    monkeypatch.setattr(llm_service, "refine_prompt", spy_refine)

    # 1. Ingest a ChatGPT conversation turn with query/fragment on URL
    ingest_res = client.post(
        "/ingest",
        json={
            "user_prompt": (
                "For my Ambient Context Engine project, I use TypeScript strict mode "
                "with FastAPI and ChromaDB, and I prefer concise, modular code."
            ),
            "llm_response": (
                "Understood. I will keep solutions modular and aligned with TypeScript "
                "strict mode, FastAPI, and ChromaDB."
            ),
            "source_url": "https://chatgpt.com/c/e2e-flow-101?utm_source=test#bottom",
        },
    )
    assert ingest_res.status_code == 200
    ingest_data = ingest_res.json()
    assert ingest_data["status"] == "success"
    assert len(ingest_data["facts_stored"]) >= 1
    assert len(ingest_data["memories_stored"]) >= 1

    stored_memory = ingest_data["memories_stored"][0]
    memory_id = stored_memory["id"]
    stored_content = stored_memory["content"]
    assert stored_memory["source_platform"] == "chatgpt"

    # 2. Verify persistence in ChromaDB and GET /memories (with sanitized URL)
    assert client.app.state.database.count() >= 1
    list_res = client.get("/memories")
    assert list_res.status_code == 200
    listed_memories = list_res.json()["memories"]
    matched = next((m for m in listed_memories if m["id"] == memory_id), None)
    assert matched is not None
    assert matched["content"] == stored_content
    if matched.get("source_url"):
        assert "?" not in matched["source_url"]
        assert "#" not in matched["source_url"]

    # 3. Refine a follow-up prompt and verify memory retrieval + LLM context injection
    refine_res = client.post(
        "/refine",
        json={
            "prompt": f"Plan the next milestone for my setup: {stored_content}",
            "mode": "balanced",
        },
    )
    assert refine_res.status_code == 200
    refine_data = refine_res.json()
    assert refine_data["fallback_used"] is False
    assert refine_data["memories_used"] >= 1
    assert len(refine_data["retrieved_memories"]) >= 1
    assert len(refine_data["retrieved_context"]) >= 1
    assert any(m["id"] == memory_id for m in refine_data["retrieved_memories"])
    assert refine_data["optimized_prompt"].strip() != ""

    assert len(captured_calls) == 1
    call_args, call_kwargs = captured_calls[0]
    serialized_call = f"{call_args!r} {call_kwargs!r}"
    assert stored_content in serialized_call

    # 4. Update the stored memory via PATCH /memories/{id}
    updated_content = f"{stored_content} (verified in E2E pipeline)"
    patch_res = client.patch(
        f"/memories/{memory_id}",
        json={"content": updated_content},
    )
    assert patch_res.status_code == 200
    patched = patch_res.json()
    assert patched["id"] == memory_id
    assert patched["content"] == updated_content

    get_res = client.get(f"/memories/{memory_id}")
    assert get_res.status_code == 200
    assert get_res.json()["content"] == updated_content

    # 5. Delete the stored memory via DELETE /memories/{id}
    delete_res = client.delete(f"/memories/{memory_id}")
    assert delete_res.status_code == 200
    delete_data = delete_res.json()
    assert delete_data["deleted_id"] == memory_id
    assert delete_data["status"] == "deleted"

    missing_res = client.get(f"/memories/{memory_id}")
    assert missing_res.status_code == 404