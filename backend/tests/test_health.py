from fastapi.testclient import TestClient


def test_health_starts_empty_without_dummy_data(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["total_memories"] == 0
    assert payload["llm_configured"] is True