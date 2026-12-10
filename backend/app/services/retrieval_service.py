from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from app.config import Settings, get_settings
from app.database import VectorDatabase
from app.models.memory import MemoryCategory, MemoryItem, normalize_category
from app.models.refine import RetrievedMemory

_INACTIVE_STATUSES = frozenset({"outdated", "inactive", "archived", "deleted", "superseded"})
_PERSONAL_CATEGORIES: frozenset[MemoryCategory] = frozenset({"user_preference", "general"})
_TECHNICAL_CATEGORIES: frozenset[MemoryCategory] = frozenset(
    {
        "tech_stack",
        "coding_preference",
        "coding_convention",
        "technical_decision",
        "ongoing_project",
        "project_requirement",
        "tool",
    }
)

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "has",
        "have",
        "i",
        "in",
        "is",
        "it",
        "my",
        "of",
        "on",
        "or",
        "our",
        "that",
        "the",
        "their",
        "this",
        "to",
        "use",
        "used",
        "uses",
        "using",
        "we",
        "with",
        "project",
        "user",
    }
)

_TECHNICAL_QUERY_TERMS = frozenset(
    {
        "api",
        "app",
        "architecture",
        "auth",
        "backend",
        "bug",
        "build",
        "chrome",
        "cli",
        "code",
        "component",
        "config",
        "css",
        "database",
        "db",
        "debug",
        "deploy",
        "docker",
        "endpoint",
        "error",
        "extension",
        "fastapi",
        "fix",
        "framework",
        "frontend",
        "function",
        "git",
        "html",
        "http",
        "implement",
        "json",
        "kubernetes",
        "library",
        "migration",
        "model",
        "module",
        "next",
        "node",
        "orm",
        "package",
        "pydantic",
        "pytest",
        "python",
        "query",
        "react",
        "refactor",
        "repo",
        "rest",
        "route",
        "schema",
        "script",
        "server",
        "service",
        "sql",
        "stack",
        "test",
        "ts",
        "typescript",
        "ui",
        "vector",
        "vite",
        "wxt",
    }
)

_PERSONAL_QUERY_TERMS = frozenset(
    {
        "bio",
        "career",
        "communication",
        "explain",
        "format",
        "goal",
        "goals",
        "habit",
        "hobby",
        "hobbies",
        "learning",
        "life",
        "personal",
        "prefer",
        "preference",
        "preferences",
        "resume",
        "schedule",
        "style",
        "summary",
        "tone",
        "writing",
    }
)

_NEGATION_OR_MIGRATION_CUES = (
    "no longer",
    "don't use",
    "do not use",
    "stopped using",
    "avoid ",
    "instead of",
    "switched to",
    "switched from",
    "migrated to",
    "migrated from",
    "moved to",
    "moved from",
    "replaced ",
    "deprecated",
)

# Mutually exclusive technical choice slots used for deterministic contradiction detection
_EXCLUSIVE_SLOTS: dict[str, tuple[str, ...]] = {
    "database": (
        "postgresql",
        "postgres",
        "mongodb",
        "mysql",
        "mariadb",
        "sqlite",
        "dynamodb",
        "cockroachdb",
        "cassandra",
        "supabase",
        "firebase",
        "firestore",
    ),
    "backend_framework": (
        "fastapi",
        "django",
        "flask",
        "express",
        "nestjs",
        "koa",
        "hono",
        "rails",
        "spring boot",
        "gin",
        "fiber",
        "actix",
        "laravel",
    ),
    "frontend_framework": (
        "react",
        "vue",
        "angular",
        "svelte",
        "solidjs",
        "preact",
        "qwik",
    ),
    "package_manager": (
        "npm",
        "pnpm",
        "yarn",
        "bun",
        "poetry",
        "pipenv",
        "uv",
    ),
    "orm": (
        "sqlalchemy",
        "prisma",
        "drizzle",
        "typeorm",
        "sequelize",
        "tortoise",
        "peewee",
    ),
    "test_runner": (
        "pytest",
        "unittest",
        "jest",
        "vitest",
        "mocha",
        "cypress",
        "playwright",
    ),
    "css_framework": (
        "tailwind",
        "bootstrap",
        "mui",
        "chakra",
        "styled-components",
    ),
}

_SLOT_ALIASES: dict[str, str] = {
    "postgres": "postgresql",
    "firestore": "firebase",
}

_WORD_RE = re.compile(r"[a-z0-9][a-z0-9_+#.-]*")


def distance_to_relevance_score(distance: float, metric: str = "l2") -> float:
    """Convert a ChromaDB distance into a normalized [0.0, 1.0] relevance score."""
    safe_distance = max(0.0, float(distance))
    normalized_metric = metric.strip().lower()

    if normalized_metric == "l2":
        # DefaultEmbeddingFunction (all-MiniLM-L6-v2) outputs L2-normalized vectors:
        # squared L2 distance d = ||u - v||^2 = 2 * (1 - cos(u, v)), so 1 - d/2 == cos(u, v).
        score = 1.0 - (safe_distance / 2.0)
    elif normalized_metric in {"cosine", "ip"}:
        score = 1.0 - safe_distance
    else:
        score = 1.0 / (1.0 + safe_distance)

    return round(max(0.0, min(1.0, score)), 4)


def format_memory_for_context(memory: RetrievedMemory) -> str:
    return f"- [{memory.category} | {memory.source_platform}] {memory.content}"


def _normalize_text(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", text.strip().lower())
    return cleaned.rstrip(".,;:!?")


def _extract_tokens(text: str) -> set[str]:
    return {
        token
        for token in _WORD_RE.findall(text.lower())
        if len(token) > 1 and token not in _STOPWORDS
    }


def _parse_created_at_timestamp(created_at: str) -> float:
    if not created_at:
        return 0.0
    try:
        parsed = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except ValueError:
        return 0.0


def _compute_recency_score(created_at_ts: float, now_ts: float) -> float:
    if created_at_ts <= 0.0:
        return 0.5
    age_days = max(0.0, (now_ts - created_at_ts) / 86400.0)
    # Smooth decay: today -> 1.0, 90 days old -> 0.5, 270 days old -> 0.25
    return 1.0 / (1.0 + (age_days / 90.0))


def _is_inactive_or_superseded(metadata: dict[str, Any]) -> bool:
    status = str(metadata.get("status", "active")).strip().lower()
    if status in _INACTIVE_STATUSES:
        return True
    superseded_by = metadata.get("superseded_by")
    if isinstance(superseded_by, str) and superseded_by.strip():
        return True
    if superseded_by not in (None, "", False):
        return True
    if metadata.get("is_active") is False:
        return True
    return False


def _detect_query_intent(query: str) -> tuple[bool, bool]:
    tokens = set(_WORD_RE.findall(query.lower()))
    is_technical = bool(tokens & _TECHNICAL_QUERY_TERMS)
    is_personal = bool(tokens & _PERSONAL_QUERY_TERMS)
    return is_technical, is_personal


def _detect_slot_values(text: str) -> dict[str, set[str]]:
    lowered = text.lower()
    found: dict[str, set[str]] = {}
    for slot, keywords in _EXCLUSIVE_SLOTS.items():
        matched: set[str] = set()
        for keyword in keywords:
            pattern = rf"(?<![a-z0-9]){re.escape(keyword)}(?![a-z0-9])"
            if re.search(pattern, lowered):
                matched.add(_SLOT_ALIASES.get(keyword, keyword))
        if matched:
            found[slot] = matched
    return found


def _has_negation_or_migration_cue(text: str) -> bool:
    lowered = text.lower()
    return any(cue in lowered for cue in _NEGATION_OR_MIGRATION_CUES)


def _are_near_duplicates(
    norm_a: str,
    tokens_a: set[str],
    norm_b: str,
    tokens_b: set[str],
) -> bool:
    if norm_a == norm_b:
        return True
    if not tokens_a or not tokens_b:
        return False

    intersection = len(tokens_a & tokens_b)
    union = len(tokens_a | tokens_b)
    jaccard = intersection / union
    if jaccard >= 0.75:
        return True

    min_len = min(len(tokens_a), len(tokens_b))
    if min_len >= 4 and (intersection / min_len) >= 0.85:
        return True

    return False


def _are_conflicting_memories(
    a: RetrievedMemory,
    tokens_a: set[str],
    b: RetrievedMemory,
    tokens_b: set[str],
) -> bool:
    if a.category != b.category:
        return False

    # 1. Explicit negation/migration cue on overlapping subject tokens
    cue_a = _has_negation_or_migration_cue(a.content)
    cue_b = _has_negation_or_migration_cue(b.content)
    if cue_a != cue_b and len(tokens_a & tokens_b) >= 2:
        return True

    # 2. Mutually exclusive single-choice technical slot (e.g., PostgreSQL vs MongoDB)
    slots_a = _detect_slot_values(a.content)
    slots_b = _detect_slot_values(b.content)
    shared_slots = set(slots_a.keys()) & set(slots_b.keys())
    for slot in shared_slots:
        vals_a = slots_a[slot]
        vals_b = slots_b[slot]
        # Only treat as conflicting when each memory picks a single distinct choice
        if len(vals_a) == 1 and len(vals_b) == 1 and vals_a != vals_b:
            return True

    return False


@dataclass
class _ScoredCandidate:
    memory: RetrievedMemory
    rank_score: float
    created_at_ts: float
    normalized_text: str
    tokens: set[str]


class RetrievalService:
    def __init__(
        self,
        database: VectorDatabase,
        settings: Settings | None = None,
    ) -> None:
        self._database = database
        self._settings = settings or get_settings()

    @property
    def settings(self) -> Settings:
        return self._settings

    def retrieve_memories(
        self,
        query: str,
        top_k: int | None = None,
        categories: Sequence[MemoryCategory] | None = None,
    ) -> list[RetrievedMemory]:
        cleaned_query = query.strip()
        if not cleaned_query:
            return []

        effective_top_k = top_k if top_k is not None else self._settings.retrieval_top_k
        if effective_top_k <= 0 or self._database.count() == 0:
            return []

        normalized_categories: list[MemoryCategory] = []
        if categories:
            for category in categories:
                normalized = normalize_category(category)
                if normalized not in normalized_categories:
                    normalized_categories.append(normalized)

        where: dict[str, Any] | None = None
        if len(normalized_categories) == 1:
            where = {"category": normalized_categories[0]}
        elif len(normalized_categories) > 1:
            where = {"category": {"$in": normalized_categories}}

        # Over-fetch candidate pool so filtering, dedup, and conflict resolution still yield strong matches
        candidate_k = max(effective_top_k * 3, 12)
        raw_hits = self._database.query_similar(
            cleaned_query,
            n_results=candidate_k,
            where=where,
        )
        if not raw_hits:
            return []

        metric = getattr(self._database, "distance_metric", "l2")
        is_technical, is_personal = _detect_query_intent(cleaned_query)
        explicit_category_filter = bool(normalized_categories)
        now_ts = datetime.now(timezone.utc).timestamp()

        scored_candidates: list[_ScoredCandidate] = []
        for hit in raw_hits:
            content = str(hit.get("content") or hit.get("document") or "").strip()
            if not content:
                continue

            metadata = dict(hit.get("metadata") or {})
            if _is_inactive_or_superseded(metadata):
                continue

            distance = float(hit.get("distance", 2.0))
            if (
                self._settings.retrieval_max_distance is not None
                and distance > self._settings.retrieval_max_distance
            ):
                continue

            relevance_score = distance_to_relevance_score(distance, metric=metric)
            record_id = str(hit.get("id", ""))
            memory_item = MemoryItem.from_chroma_record(record_id, content, metadata)

            # Apply stricter gating to personal/general memories during focused technical prompts
            min_threshold = self._settings.retrieval_min_relevance_score
            if (
                not explicit_category_filter
                and memory_item.category in _PERSONAL_CATEGORIES
                and is_technical
                and not is_personal
            ):
                min_threshold = max(
                    min_threshold,
                    self._settings.retrieval_personal_min_relevance_score,
                )

            if relevance_score < min_threshold:
                continue

            created_at_ts = _parse_created_at_timestamp(memory_item.created_at)
            recency_score = _compute_recency_score(created_at_ts, now_ts)

            category_boost = 0.0
            if is_technical and not is_personal and memory_item.category in _TECHNICAL_CATEGORIES:
                category_boost = 0.05
            elif is_personal and not is_technical and memory_item.category in _PERSONAL_CATEGORIES:
                category_boost = 0.05

            rank_score = (
                (0.70 * relevance_score)
                + (0.15 * float(memory_item.confidence))
                + (0.10 * recency_score)
                + category_boost
            )

            retrieved = RetrievedMemory(
                id=memory_item.id,
                content=memory_item.content,
                category=memory_item.category,
                source_platform=memory_item.source_platform,
                confidence=round(float(memory_item.confidence), 4),
                relevance_score=relevance_score,
                created_at=memory_item.created_at,
            )

            scored_candidates.append(
                _ScoredCandidate(
                    memory=retrieved,
                    rank_score=round(rank_score, 6),
                    created_at_ts=created_at_ts,
                    normalized_text=_normalize_text(retrieved.content),
                    tokens=_extract_tokens(retrieved.content),
                )
            )

        if not scored_candidates:
            return []

        # Deterministic ranking: primary composite score -> relevance -> confidence -> recency -> id
        scored_candidates.sort(
            key=lambda c: (
                c.rank_score,
                c.memory.relevance_score,
                c.memory.confidence,
                c.created_at_ts,
                c.memory.id,
            ),
            reverse=True,
        )

        # 1. Deduplicate exact and near-duplicate memories (preserving higher-ranked entry)
        deduped: list[_ScoredCandidate] = []
        for candidate in scored_candidates:
            if any(
                _are_near_duplicates(
                    candidate.normalized_text,
                    candidate.tokens,
                    kept.normalized_text,
                    kept.tokens,
                )
                for kept in deduped
            ):
                continue
            deduped.append(candidate)

        # 2. Resolve contradictions: prefer newer created_at, then higher confidence, then relevance
        resolved: list[_ScoredCandidate] = []
        for candidate in deduped:
            replaced_index: int | None = None
            discard_candidate = False

            for idx, existing in enumerate(resolved):
                if _are_conflicting_memories(
                    candidate.memory,
                    candidate.tokens,
                    existing.memory,
                    existing.tokens,
                ):
                    candidate_priority = (
                        candidate.created_at_ts,
                        candidate.memory.confidence,
                        candidate.memory.relevance_score,
                    )
                    existing_priority = (
                        existing.created_at_ts,
                        existing.memory.confidence,
                        existing.memory.relevance_score,
                    )
                    if candidate_priority > existing_priority:
                        replaced_index = idx
                    else:
                        discard_candidate = True
                    break

            if discard_candidate:
                continue
            if replaced_index is not None:
                resolved[replaced_index] = candidate
            else:
                resolved.append(candidate)

        # Re-sort after conflict replacement
        resolved.sort(
            key=lambda c: (
                c.rank_score,
                c.memory.relevance_score,
                c.memory.confidence,
                c.created_at_ts,
                c.memory.id,
            ),
            reverse=True,
        )

        # 3. Enforce top_k and configurable context character budget
        selected: list[RetrievedMemory] = []
        used_chars = 0
        max_chars = self._settings.retrieval_max_context_chars

        for candidate in resolved:
            if len(selected) >= effective_top_k:
                break
            formatted_line = format_memory_for_context(candidate.memory)
            line_cost = len(formatted_line) + (1 if selected else 0)
            if used_chars + line_cost > max_chars:
                continue
            selected.append(candidate.memory)
            used_chars += line_cost

        return selected

    def retrieve_context(
        self,
        query: str,
        top_k: int | None = None,
        categories: Sequence[MemoryCategory] | None = None,
    ) -> list[str]:
        memories = self.retrieve_memories(query, top_k=top_k, categories=categories)
        return [memory.content for memory in memories]

    # Backward-compatible alias
    retrieve = retrieve_context