from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import chromadb

from app.config import Settings, get_settings
from app.models.memory import (
    MemoryItem,
    StructuredMemory,
    normalize_category,
)

logger = logging.getLogger(__name__)


class DatabaseError(Exception):
    """Raised when ChromaDB storage operations fail."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            return parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def _sanitize_source_url(raw_url: str | None) -> str:
    """Strip query strings, fragments, and embedded credentials without importing app.services."""
    if not raw_url:
        return ""
    cleaned = raw_url.strip()
    if not cleaned:
        return ""

    try:
        parts = urlsplit(cleaned)
    except ValueError:
        return cleaned.split("?", 1)[0].split("#", 1)[0]

    if not parts.scheme or not parts.hostname:
        return cleaned.split("?", 1)[0].split("#", 1)[0]

    host = parts.hostname
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = f"{host}:{parts.port}" if parts.port else host

    return urlunsplit((parts.scheme.lower(), netloc, parts.path, "", ""))


class VectorDatabase:
    def __init__(
        self,
        settings: Settings | None = None,
        *,
        client: Any = None,
        collection_name: str | None = None,
        persist_path: str | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        resolved_collection = (
            collection_name or self._settings.chroma_collection_name
        )

        try:
            if client is not None:
                self._client = client
            else:
                raw_path = persist_path or self._settings.chroma_db_path
                db_path = Path(raw_path)
                db_path.mkdir(parents=True, exist_ok=True)
                self._client = chromadb.PersistentClient(path=str(db_path))

            self._collection = self._client.get_or_create_collection(
                name=resolved_collection,
                metadata={"hnsw:space": "cosine"},
            )
        except Exception as exc:
            logger.error("ChromaDB initialization failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to initialize vector storage.") from exc

    @property
    def collection(self) -> Any:
        return self._collection

    @property
    def distance_metric(self) -> str:
        meta = getattr(self._collection, "metadata", None) or {}
        return str(meta.get("hnsw:space", "cosine")).lower()

    def count(self) -> int:
        try:
            return int(self._collection.count())
        except Exception as exc:
            logger.error("ChromaDB count failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to read memory count.") from exc

    def health_check(self) -> int:
        """Verify ChromaDB connectivity and return current memory count."""
        return self.count()

    def add_memory(
        self,
        memory: StructuredMemory,
        memory_id: str | None = None,
    ) -> MemoryItem:
        record_id = memory_id or str(uuid.uuid4())
        created_at = memory.created_at or utc_now_iso()
        sanitized_url = _sanitize_source_url(memory.source_url)

        metadata: dict[str, Any] = {
            "category": normalize_category(memory.category),
            "source_platform": memory.source_platform,
            "source_url": sanitized_url,
            "confidence": float(memory.confidence),
            "source": memory.source,
            "created_at": created_at,
        }
        if memory.updated_at:
            metadata["updated_at"] = memory.updated_at

        try:
            self._collection.add(
                ids=[record_id],
                documents=[memory.content],
                metadatas=[metadata],
            )
        except Exception as exc:
            logger.error("ChromaDB add_memory failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to store memory.") from exc

        return MemoryItem.from_chroma_record(record_id, memory.content, metadata)

    def get_memory(self, memory_id: str) -> MemoryItem | None:
        try:
            result = self._collection.get(
                ids=[memory_id],
                include=["documents", "metadatas"],
            )
        except Exception as exc:
            logger.error("ChromaDB get_memory failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to retrieve memory.") from exc

        ids = result.get("ids") or []
        documents = result.get("documents") or []
        metadatas = result.get("metadatas") or []
        if not ids:
            return None
        return MemoryItem.from_chroma_record(
            ids[0],
            documents[0] if documents else "",
            metadatas[0] if metadatas else {},
        )

    def get_all_memories(self) -> list[MemoryItem]:
        try:
            result = self._collection.get(include=["documents", "metadatas"])
        except Exception as exc:
            logger.error("ChromaDB get_all_memories failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to read memories.") from exc

        ids = result.get("ids") or []
        documents = result.get("documents") or []
        metadatas = result.get("metadatas") or []

        items = [
            MemoryItem.from_chroma_record(
                record_id,
                documents[idx] if idx < len(documents) else "",
                metadatas[idx] if idx < len(metadatas) else {},
            )
            for idx, record_id in enumerate(ids)
        ]
        items.sort(key=lambda item: item.created_at or "", reverse=True)
        return items

    def list_memories(
        self,
        limit: int = 50,
        offset: int = 0,
        *,
        q: str | None = None,
        category: str | None = None,
        source_platform: str | None = None,
    ) -> tuple[list[MemoryItem], int]:
        items = self.get_all_memories()
        if category:
            normalized_category = normalize_category(category)
            items = [item for item in items if item.category == normalized_category]
        if source_platform:
            normalized_platform = source_platform.strip().lower()
            items = [
                item for item in items if item.source_platform == normalized_platform
            ]
        if q and q.strip():
            needle = q.strip().lower()
            items = [
                item
                for item in items
                if needle in item.content.lower()
                or needle in item.category.lower()
                or needle in item.source_platform.lower()
            ]
        total = len(items)
        return items[offset : offset + limit], total

    def search_memories(
        self,
        q: str,
        *,
        category: str | None = None,
        source_platform: str | None = None,
        limit: int = 20,
    ) -> list[MemoryItem]:
        query = q.strip()
        if not query:
            items, _ = self.list_memories(
                limit=limit,
                offset=0,
                category=category,
                source_platform=source_platform,
            )
            return items

        substring_matches, _ = self.list_memories(
            limit=limit,
            offset=0,
            q=query,
            category=category,
            source_platform=source_platform,
        )
        seen_ids = {item.id for item in substring_matches}
        combined = list(substring_matches)

        if len(combined) < limit:
            where = self._build_where(category=category, source_platform=source_platform)
            semantic_hits = self.query_similar(
                query,
                n_results=max(limit, 10),
                where=where,
            )
            for hit in semantic_hits:
                hit_id = str(hit.get("id", ""))
                if not hit_id or hit_id in seen_ids:
                    continue
                item = MemoryItem.from_chroma_record(
                    hit_id,
                    str(hit.get("content", "")),
                    hit.get("metadata") if isinstance(hit.get("metadata"), dict) else {},
                )
                combined.append(item)
                seen_ids.add(hit_id)
                if len(combined) >= limit:
                    break

        return combined[:limit]

    def update_memory(
        self,
        memory_id: str,
        *,
        content: str | None = None,
        category: str | None = None,
    ) -> MemoryItem | None:
        existing = self.get_memory(memory_id)
        if existing is None:
            return None

        next_content = content.strip() if content is not None else existing.content
        next_category = (
            normalize_category(category) if category is not None else existing.category
        )
        updated_at = utc_now_iso()

        metadata: dict[str, Any] = {
            "category": next_category,
            "source_platform": existing.source_platform,
            "source_url": _sanitize_source_url(existing.source_url),
            "confidence": float(existing.confidence),
            "source": existing.source,
            "created_at": existing.created_at or updated_at,
            "updated_at": updated_at,
        }

        try:
            self._collection.update(
                ids=[memory_id],
                documents=[next_content],
                metadatas=[metadata],
            )
        except Exception as exc:
            logger.error("ChromaDB update_memory failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to update memory.") from exc

        return MemoryItem.from_chroma_record(memory_id, next_content, metadata)

    def query_similar(
        self,
        query_text: str,
        n_results: int = 5,
        where: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        total = self.count()
        if total == 0:
            return []

        effective_n = max(1, min(n_results, total))
        kwargs: dict[str, Any] = {
            "query_texts": [query_text],
            "n_results": effective_n,
            "include": ["documents", "metadatas", "distances"],
        }
        if where:
            kwargs["where"] = where

        try:
            result = self._collection.query(**kwargs)
        except Exception as exc:
            logger.error("ChromaDB query_similar failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to query vector storage.") from exc

        ids = (result.get("ids") or [[]])[0]
        documents = (result.get("documents") or [[]])[0]
        metadatas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]

        hits: list[dict[str, Any]] = []
        for idx, record_id in enumerate(ids):
            doc = documents[idx] if idx < len(documents) else ""
            meta = metadatas[idx] if idx < len(metadatas) else {}
            dist = distances[idx] if idx < len(distances) else None
            hits.append(
                {
                    "id": record_id,
                    "content": doc,
                    "document": doc,
                    "metadata": meta or {},
                    "distance": float(dist) if dist is not None else None,
                }
            )
        return hits

    def delete_memory(self, memory_id: str) -> bool:
        existing = self.get_memory(memory_id)
        if existing is None:
            return False
        try:
            self._collection.delete(ids=[memory_id])
        except Exception as exc:
            logger.error("ChromaDB delete_memory failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to delete memory.") from exc
        return True

    def delete_memories(
        self, memory_ids: list[str]
    ) -> tuple[list[str], list[str]]:
        unique_ids = list(dict.fromkeys(memory_ids))
        if not unique_ids:
            return [], []

        try:
            existing = self._collection.get(ids=unique_ids, include=[])
            found_set = set(existing.get("ids") or [])
            deleted_ids = [mid for mid in unique_ids if mid in found_set]
            not_found_ids = [mid for mid in unique_ids if mid not in found_set]
            if deleted_ids:
                self._collection.delete(ids=deleted_ids)
        except Exception as exc:
            logger.error("ChromaDB delete_memories failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to bulk delete memories.") from exc

        return deleted_ids, not_found_ids

    def clear_all(self) -> int:
        try:
            existing = self._collection.get(include=[])
            ids = list(existing.get("ids") or [])
            if ids:
                self._collection.delete(ids=ids)
            return len(ids)
        except Exception as exc:
            logger.error("ChromaDB clear_all failed: %s", type(exc).__name__)
            raise DatabaseError("Failed to clear memories.") from exc

    def prune_older_than(self, retention_days: int) -> int:
        """Delete memories whose created_at timestamp is older than retention_days."""
        if retention_days < 1:
            return 0

        cutoff = datetime.now(timezone.utc) - timedelta(days=retention_days)
        all_memories = self.get_all_memories()
        expired_ids: list[str] = []

        for item in all_memories:
            created = _parse_iso_timestamp(item.created_at)
            if created is not None and created < cutoff:
                expired_ids.append(item.id)

        if not expired_ids:
            return 0

        deleted_ids, _ = self.delete_memories(expired_ids)
        return len(deleted_ids)

    @staticmethod
    def _build_where(
        *,
        category: str | None = None,
        source_platform: str | None = None,
    ) -> dict[str, Any] | None:
        clauses: list[dict[str, Any]] = []
        if category:
            clauses.append({"category": normalize_category(category)})
        if source_platform:
            clauses.append({"source_platform": source_platform.strip().lower()})
        if not clauses:
            return None
        if len(clauses) == 1:
            return clauses[0]
        return {"$and": clauses}