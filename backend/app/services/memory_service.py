from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from starlette.concurrency import run_in_threadpool

from app.config import Settings, get_settings
from app.database import VectorDatabase
from app.models.memory import (
    BulkDeleteResponse,
    ClearMemoriesResponse,
    IngestResponse,
    MemoryCreateRequest,
    MemoryItem,
    MemoryStatsResponse,
    MemoryUpdateRequest,
    StructuredMemory,
    detect_source_platform,
    normalize_category,
)
from app.services.llm_service import LLMService
from app.services.privacy_filter import (
    contains_sensitive_secret,
    detect_secret_types,
    sanitize_source_url,
)

logger = logging.getLogger(__name__)


class MemoryNotFoundError(Exception):
    """Raised when a requested memory ID does not exist."""


class SensitiveContentError(Exception):
    """Raised when a memory write contains detected credentials or secrets."""


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


class MemoryService:
    def __init__(
        self,
        database: VectorDatabase,
        llm_service: LLMService,
        settings: Settings | None = None,
    ) -> None:
        self._database = database
        self._llm_service = llm_service
        self._settings = settings or get_settings()

    async def count(self) -> int:
        return await run_in_threadpool(self._database.count)

    async def ingest_conversation(
        self,
        *,
        user_prompt: str,
        llm_response: str,
        source_url: str = "",
    ) -> IngestResponse:
        cleaned_prompt = user_prompt.strip()
        cleaned_response = llm_response.strip()
        if not cleaned_prompt or not cleaned_response:
            return IngestResponse(status="ignored_empty")

        sanitized_url = sanitize_source_url(source_url)
        platform = detect_source_platform(sanitized_url)

        candidates = await self._llm_service.extract_memories(
            cleaned_prompt,
            cleaned_response,
        )
        if not candidates:
            return IngestResponse(status="no_high_value_facts")

        stored: list[MemoryItem] = []
        skipped_duplicates = 0
        skipped_low_confidence = 0
        skipped_sensitive = 0

        max_facts = self._settings.ingest_max_facts_per_turn
        min_confidence = self._settings.ingest_min_confidence
        dedup_max_distance = self._settings.ingest_dedup_max_distance

        for candidate in candidates[:max_facts]:
            if candidate.confidence < min_confidence:
                skipped_low_confidence += 1
                continue

            secret_types = detect_secret_types(candidate.content)
            if secret_types:
                skipped_sensitive += 1
                logger.info(
                    "Blocked sensitive memory candidate during ingest (platform=%s, rule_count=%d)",
                    platform,
                    len(secret_types),
                )
                continue

            is_dup = await run_in_threadpool(
                self._is_duplicate,
                candidate.content,
                dedup_max_distance,
            )
            if is_dup:
                skipped_duplicates += 1
                continue

            structured = StructuredMemory(
                content=candidate.content,
                category=normalize_category(candidate.category),
                source_platform=platform,
                source_url=sanitized_url,
                confidence=candidate.confidence,
                source="auto_ingest",
            )
            saved = await run_in_threadpool(self._database.add_memory, structured)
            stored.append(saved)

        status_label = "success" if stored else "no_high_value_facts"
        logger.info(
            "Ingest completed (platform=%s, stored=%d, dup=%d, low_conf=%d, sensitive=%d)",
            platform,
            len(stored),
            skipped_duplicates,
            skipped_low_confidence,
            skipped_sensitive,
        )
        return IngestResponse(
            facts_stored=[item.content for item in stored],
            memories_stored=stored,
            skipped_duplicates=skipped_duplicates,
            skipped_low_confidence=skipped_low_confidence,
            skipped_sensitive=skipped_sensitive,
            status=status_label,
        )

    def _is_duplicate(self, content: str, max_distance: float) -> bool:
        hits = self._database.query_similar(content, n_results=1)
        if not hits:
            return False
        first: Any = hits[0]
        if isinstance(first, dict):
            distance = first.get("distance")
            existing_content = str(first.get("content", "")).strip().lower()
            if existing_content == content.strip().lower():
                return True
            if distance is not None and float(distance) <= max_distance:
                return True
        return False

    async def list_memories(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        q: str | None = None,
        category: str | None = None,
        source_platform: str | None = None,
    ) -> tuple[list[MemoryItem], int]:
        return await run_in_threadpool(
            self._database.list_memories,
            limit,
            offset,
            q=q,
            category=category,
            source_platform=source_platform,
        )

    async def search_memories(
        self,
        *,
        q: str,
        category: str | None = None,
        source_platform: str | None = None,
        limit: int = 20,
    ) -> list[MemoryItem]:
        return await run_in_threadpool(
            self._database.search_memories,
            q,
            category=category,
            source_platform=source_platform,
            limit=limit,
        )

    async def get_memory(self, memory_id: str) -> MemoryItem:
        item = await run_in_threadpool(self._database.get_memory, memory_id)
        if item is None:
            raise MemoryNotFoundError(f"Memory '{memory_id}' not found.")
        return item

    async def create_memory(self, payload: MemoryCreateRequest) -> MemoryItem:
        if contains_sensitive_secret(payload.content):
            raise SensitiveContentError(
                "Memory content appears to contain a credential, API key, or secret and cannot be stored."
            )

        sanitized_url = sanitize_source_url(payload.source_url)
        platform = payload.source_platform
        if platform == "unknown" and sanitized_url:
            platform = detect_source_platform(sanitized_url)

        structured = StructuredMemory(
            content=payload.content,
            category=normalize_category(payload.category),
            source_platform=platform,
            source_url=sanitized_url,
            confidence=payload.confidence,
            source=payload.source,
        )
        return await run_in_threadpool(self._database.add_memory, structured)

    async def update_memory(
        self,
        memory_id: str,
        payload: MemoryUpdateRequest,
    ) -> MemoryItem:
        if payload.content is not None and contains_sensitive_secret(payload.content):
            raise SensitiveContentError(
                "Updated memory content appears to contain a credential, API key, or secret and cannot be stored."
            )

        updated = await run_in_threadpool(
            self._database.update_memory,
            memory_id,
            content=payload.content,
            category=payload.category,
        )
        if updated is None:
            raise MemoryNotFoundError(f"Memory '{memory_id}' not found.")
        return updated

    async def delete_memory(self, memory_id: str) -> str:
        deleted = await run_in_threadpool(self._database.delete_memory, memory_id)
        if not deleted:
            raise MemoryNotFoundError(f"Memory '{memory_id}' not found.")
        return memory_id

    async def bulk_delete_memories(self, ids: list[str]) -> BulkDeleteResponse:
        deleted_ids, not_found_ids = await run_in_threadpool(
            self._database.delete_memories, ids
        )
        return BulkDeleteResponse(
            deleted_ids=deleted_ids,
            not_found_ids=not_found_ids,
            deleted_count=len(deleted_ids),
        )

    async def clear_all_memories(self) -> ClearMemoriesResponse:
        deleted_count = await run_in_threadpool(self._database.clear_all)
        return ClearMemoriesResponse(deleted_count=deleted_count, status="cleared")

    async def prune_expired_memories(
        self, retention_days: int | None = None
    ) -> int:
        days = (
            retention_days
            if retention_days is not None
            else self._settings.memory_retention_days
        )
        if days is None:
            return 0
        pruned = await run_in_threadpool(self._database.prune_older_than, days)
        if pruned > 0:
            logger.info(
                "Pruned %d expired memories older than %d days.",
                pruned,
                days,
            )
        return pruned

    async def get_stats(self) -> MemoryStatsResponse:
        items = await run_in_threadpool(self._database.get_all_memories)
        now = datetime.now(timezone.utc)
        cutoff_24h = now - timedelta(hours=24)
        cutoff_7d = now - timedelta(days=7)

        recent_24h = 0
        recent_7d = 0
        by_category: dict[str, int] = {}
        by_platform: dict[str, int] = {}
        last_memory_at: str | None = None
        last_dt: datetime | None = None

        for item in items:
            by_category[item.category] = by_category.get(item.category, 0) + 1
            by_platform[item.source_platform] = (
                by_platform.get(item.source_platform, 0) + 1
            )
            dt = _parse_iso(item.created_at)
            if dt is not None:
                if dt >= cutoff_24h:
                    recent_24h += 1
                if dt >= cutoff_7d:
                    recent_7d += 1
                if last_dt is None or dt > last_dt:
                    last_dt = dt
                    last_memory_at = item.created_at

        return MemoryStatsResponse(
            total_memories=len(items),
            recent_24h=recent_24h,
            recent_7d=recent_7d,
            by_category=by_category,
            by_platform=by_platform,
            last_memory_at=last_memory_at,
        )