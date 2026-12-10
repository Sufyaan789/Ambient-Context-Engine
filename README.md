# Ambient Context Engine

Cross-platform AI memory and context-aware prompt optimization system for **ChatGPT**, **Claude**, and **Gemini**.

## Architecture

- **Browser Extension (WXT + React 19 + TypeScript):** Captures conversation turns, refines prompts inline, and provides a popup dashboard (`Memories`, `Refine`, `Settings`).
- **Backend Orchestrator (FastAPI + Pydantic + ChromaDB + LangChain + Groq):**
  - `backend/app/config.py` — Environment-driven configuration via `pydantic-settings`.
  - `backend/app/database.py` — Persistent ChromaDB client with `DefaultEmbeddingFunction`.
  - `backend/app/services/` — Isolated `LLMService`, `RetrievalService`, and `MemoryService`.
  - `backend/app/routers/` — HTTP endpoints for `/health`, `/refine`, `/ingest`, and `/memories`.

## API Contract

| Method | Endpoint | Request Body | Response Body |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | — | `{ status, total_memories, model, llm_configured }` |
| `POST` | `/refine` | `{ prompt, top_k? }` | `{ optimized_prompt, retrieved_context }` |
| `POST` | `/ingest` | `{ user_prompt, llm_response, source_url }` | `{ facts_stored, status }` |
| `GET` | `/memories` | Query: `limit`, `offset` | `{ memories, total }` |
| `POST` | `/memories` | `{ content, source?, category? }` | `{ id, content, source, category, created_at }` |
| `DELETE` | `/memories/{memory_id}` | — | `{ deleted_id, status }` |

## Installation

### 1. Backend Setup (Python 3.11+)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env