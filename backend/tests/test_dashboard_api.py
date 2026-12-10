from __future__ import annotations


def test_get_and_update_single_memory(client) -> None:
    created = client.post(
        "/memories",
        json={
            "content": "Uses FastAPI with Python 3.14 on Windows",
            "category": "tech_stack",
            "source_platform": "manual",
        },
    )
    assert created.status_code == 201
    memory_id = created.json()["id"]
    assert created.json()["updated_at"] is None

    fetched = client.get(f"/memories/{memory_id}")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == memory_id

    missing = client.get("/memories/non-existent-id")
    assert missing.status_code == 404

    updated = client.patch(
        f"/memories/{memory_id}",
        json={
            "content": "Uses FastAPI, ChromaDB, and Python 3.14 on Windows",
            "category": "technical_decision",
        },
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["content"] == "Uses FastAPI, ChromaDB, and Python 3.14 on Windows"
    assert body["category"] == "technical_decision"
    assert body["updated_at"] is not None

    # Reject empty payload and blank content with 422
    assert client.patch(f"/memories/{memory_id}", json={}).status_code == 422
    assert client.patch(f"/memories/{memory_id}", json={"content": "   "}).status_code == 422
    assert client.patch("/memories/missing-id", json={"content": "New"}).status_code == 404


def test_filtered_list_pagination_and_search(client) -> None:
    items = [
        {"content": "Prefers C++ over Python for DSA", "category": "coding_preference", "source_platform": "chatgpt"},
        {"content": "Uses standard CSS instead of Tailwind", "category": "coding_preference", "source_platform": "claude"},
        {"content": "Builds Ambient Context Engine with WXT", "category": "ongoing_project", "source_platform": "gemini"},
    ]
    for item in items:
        assert client.post("/memories", json=item).status_code == 201

    filtered = client.get("/memories", params={"category": "coding_preference", "limit": 1, "offset": 0})
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 2
    assert len(filtered.json()["memories"]) == 1

    platform_filtered = client.get("/memories", params={"source_platform": "gemini"})
    assert platform_filtered.status_code == 200
    assert platform_filtered.json()["total"] == 1
    assert "WXT" in platform_filtered.json()["memories"][0]["content"]

    searched = client.get("/memories/search", params={"q": "Tailwind", "category": "coding_preference"})
    assert searched.status_code == 200
    assert searched.json()["total"] >= 1
    assert any("Tailwind" in m["content"] for m in searched.json()["memories"])


def test_bulk_delete_clear_all_and_stats(client) -> None:
    ids: list[str] = []
    for idx, platform in enumerate(("chatgpt", "claude", "gemini")):
        resp = client.post(
            "/memories",
            json={
                "content": f"Stored fact number {idx}",
                "category": "general",
                "source_platform": platform,
            },
        )
        assert resp.status_code == 201
        ids.append(resp.json()["id"])

    stats = client.get("/memories/stats")
    assert stats.status_code == 200
    stats_body = stats.json()
    assert stats_body["total_memories"] == 3
    assert stats_body["recent_24h"] == 3
    assert stats_body["recent_7d"] == 3
    assert stats_body["by_platform"]["chatgpt"] == 1
    assert stats_body["by_category"]["general"] == 3
    assert stats_body["last_memory_at"] is not None

    bulk = client.post("/memories/bulk-delete", json={"ids": [ids[0], ids[1], "missing-id"]})
    assert bulk.status_code == 200
    bulk_body = bulk.json()
    assert bulk_body["deleted_count"] == 2
    assert set(bulk_body["deleted_ids"]) == {ids[0], ids[1]}
    assert bulk_body["not_found_ids"] == ["missing-id"]

    cleared = client.delete("/memories")
    assert cleared.status_code == 200
    assert cleared.json() == {"deleted_count": 1, "status": "cleared"}

    empty_stats = client.get("/memories/stats")
    assert empty_stats.status_code == 200
    assert empty_stats.json()["total_memories"] == 0
    assert empty_stats.json()["last_memory_at"] is None


def test_runtime_settings_get_and_patch(client) -> None:
    initial = client.get("/settings")
    assert initial.status_code == 200
    body = initial.json()
    assert "groq_api_key" not in body
    assert "chroma_db_path" not in body
    assert body["default_refine_mode"] in {"balanced", "detailed", "minimal"}

    patched = client.patch(
        "/settings",
        json={
            "default_refine_mode": "detailed",
            "retrieval_top_k": 8,
            "ingest_min_confidence": 0.75,
        },
    )
    assert patched.status_code == 200
    updated = patched.json()
    assert updated["default_refine_mode"] == "detailed"
    assert updated["retrieval_top_k"] == 8
    assert updated["ingest_min_confidence"] == 0.75

    assert client.patch("/settings", json={"retrieval_top_k": 99}).status_code == 422
    assert client.patch("/settings", json={}).status_code == 422