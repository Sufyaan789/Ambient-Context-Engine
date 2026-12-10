"""Development-only script to populate ChromaDB with sample cross-LLM memories.

Usage (from backend/):
    python -m scripts.seed_dev
    python -m scripts.seed_dev --force
"""

from __future__ import annotations

import argparse
import sys

from app.config import get_settings
from app.database import VectorDatabase
from app.services.llm_service import LLMService
from app.services.memory_service import MemoryService

SAMPLE_MEMORIES = [
    {
        "content": "Browser extension stack: WXT with React 19 and TypeScript.",
        "source": "claude.ai",
        "category": "tech_stack",
    },
    {
        "content": "Backend architecture: FastAPI with Pydantic validation, ChromaDB vector storage, LangChain, and Groq inference.",
        "source": "chatgpt.com",
        "category": "architecture",
    },
    {
        "content": "Coding preference: Keep modules small, strictly typed, and avoid hardcoded configuration values.",
        "source": "gemini.google.com",
        "category": "coding_style",
    },
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed development memories into ChromaDB.")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Insert sample memories even if the collection is already non-empty.",
    )
    args = parser.parse_args()

    settings = get_settings()
    if settings.app_env != "development":
        print(
            f"Refusing to seed: APP_ENV is '{settings.app_env}' (must be 'development').",
            file=sys.stderr,
        )
        return 1

    db = VectorDatabase(settings)
    if db.count() > 0 and not args.force:
        print(
            f"Collection already has {db.count()} memories. Re-run with --force to append sample data."
        )
        return 0

    memory_service = MemoryService(database=db, llm_service=LLMService(settings))
    for sample in SAMPLE_MEMORIES:
        memory_service.add_memory(
            content=sample["content"],
            source=sample["source"],
            category=sample["category"],
        )

    print(f"Seeded {len(SAMPLE_MEMORIES)} development memories. Total memories: {db.count()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())