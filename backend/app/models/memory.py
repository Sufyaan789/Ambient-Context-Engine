from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator

MemoryCategory = Literal[
    "user_preference",
    "coding_preference",
    "tech_stack",
    "ongoing_project",
    "technical_decision",
    "coding_convention",
    "tool",
    "project_requirement",
    "long_term_goal",
    "context",
    "project_context",
    "personal_info",
    "workflow",
    "constraint",
    "goal",
    "general",
]

SourcePlatform = Literal[
    "chatgpt",
    "claude",
    "gemini",
    "manual",
    "unknown",
]

VALID_CATEGORIES: set[str] = {
    "user_preference",
    "coding_preference",
    "tech_stack",
    "ongoing_project",
    "technical_decision",
    "coding_convention",
    "tool",
    "project_requirement",
    "long_term_goal",
    "context",
    "project_context",
    "personal_info",
    "workflow",
    "constraint",
    "goal",
    "general",
}

CATEGORY_ALIASES: dict[str, MemoryCategory] = {
    "code_preference": "coding_preference",
    "coding": "coding_preference",
    "preference": "user_preference",
    "preferences": "user_preference",
    "project": "ongoing_project",
    "stack": "tech_stack",
    "technology": "tech_stack",
    "tech": "tech_stack",
    "personal": "personal_info",
    "profile": "personal_info",
    "process": "workflow",
    "constraints": "constraint",
    "rule": "constraint",
    "goals": "long_term_goal",
    "objective": "long_term_goal",
}


def normalize_category(raw: str | None) -> MemoryCategory:
    if not raw:
        return "general"
    cleaned = raw.strip().lower().replace("-", "_").replace(" ", "_")
    if cleaned in VALID_CATEGORIES:
        return cleaned  # type: ignore[return-value]
    return CATEGORY_ALIASES.get(cleaned, "general")


def detect_source_platform(source_url: str | None) -> SourcePlatform:
    if not source_url:
        return "unknown"
    lowered = source_url.strip().lower()
    if lowered == "manual":
        return "manual"
    try:
        host = (urlparse(lowered).hostname or "").lower()
    except ValueError:
        host = lowered

    if "chatgpt.com" in host or "chat.openai.com" in host or "openai.com" in host:
        return "chatgpt"
    if "claude.ai" in host or "anthropic.com" in host:
        return "claude"
    if "gemini.google.com" in host:
        return "gemini"
    return "unknown"


class ExtractedMemoryCandidate(BaseModel):
    content: str = Field(..., min_length=3, max_length=1000)
    category: str = Field(default="general")
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)

    @field_validator("content")
    @classmethod
    def strip_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Memory content cannot be blank.")
        return cleaned

    @field_validator("category", mode="before")
    @classmethod
    def clean_category(cls, value: object) -> MemoryCategory:
        return normalize_category(str(value) if value is not None else None)


class StructuredMemory(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)
    category: MemoryCategory = Field(default="general")
    source_platform: SourcePlatform = Field(default="unknown")
    source_url: str = Field(default="")
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    source: str = Field(default="auto_ingest")
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    updated_at: str | None = Field(default=None)


class MemoryItem(BaseModel):
    id: str
    content: str
    category: MemoryCategory = "general"
    source_platform: SourcePlatform = "unknown"
    source_url: str = ""
    confidence: float = 1.0
    source: str = "auto_ingest"
    created_at: str = ""
    updated_at: str | None = None

    @classmethod
    def from_chroma_record(
        cls,
        record_id: str,
        document: str,
        metadata: dict[str, Any] | None = None,
    ) -> MemoryItem:
        meta = metadata or {}
        raw_platform = str(meta.get("source_platform", "unknown")).strip().lower()
        platform: SourcePlatform = (
            raw_platform  # type: ignore[assignment]
            if raw_platform in {"chatgpt", "claude", "gemini", "manual", "unknown"}
            else "unknown"
        )
        raw_updated = meta.get("updated_at")
        return cls(
            id=record_id,
            content=document,
            category=normalize_category(str(meta.get("category", "general"))),
            source_platform=platform,
            source_url=str(meta.get("source_url", "")),
            confidence=float(meta.get("confidence", 1.0)),
            source=str(meta.get("source", "auto_ingest")),
            created_at=str(meta.get("created_at", "")),
            updated_at=str(raw_updated) if raw_updated else None,
        )


class IngestRequest(BaseModel):
    user_prompt: str = Field(default="")
    llm_response: str = Field(default="")
    source_url: str = Field(default="")


class IngestResponse(BaseModel):
    facts_stored: list[str] = Field(default_factory=list)
    memories_stored: list[MemoryItem] = Field(default_factory=list)
    skipped_duplicates: int = 0
    skipped_low_confidence: int = 0
    skipped_sensitive: int = 0
    status: str = "success"


class MemoryCreateRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)
    category: MemoryCategory = Field(default="general")
    source_platform: SourcePlatform = Field(default="manual")
    source_url: str = Field(default="")
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    source: str = Field(default="manual")

    @field_validator("content")
    @classmethod
    def strip_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Memory content cannot be blank.")
        return cleaned

    @field_validator("category", mode="before")
    @classmethod
    def normalize_cat(cls, value: object) -> MemoryCategory:
        return normalize_category(str(value) if value is not None else None)


class MemoryUpdateRequest(BaseModel):
    content: str | None = Field(default=None, min_length=1, max_length=2000)
    category: MemoryCategory | None = Field(default=None)

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Memory content cannot be blank.")
        return cleaned

    @field_validator("category", mode="before")
    @classmethod
    def normalize_cat(cls, value: object) -> MemoryCategory | None:
        if value is None:
            return None
        return normalize_category(str(value))


class MemoryListResponse(BaseModel):
    memories: list[MemoryItem]
    total: int


class MemorySearchResponse(BaseModel):
    memories: list[MemoryItem]
    total: int
    query: str


class MemoryDeleteResponse(BaseModel):
    deleted_id: str
    status: str = "deleted"


class BulkDeleteRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1, max_length=500)


class BulkDeleteResponse(BaseModel):
    deleted_ids: list[str]
    not_found_ids: list[str]
    deleted_count: int


class ClearMemoriesResponse(BaseModel):
    deleted_count: int
    status: str = "cleared"


class MemoryStatsResponse(BaseModel):
    total_memories: int
    recent_24h: int
    recent_7d: int
    by_category: dict[str, int]
    by_platform: dict[str, int]
    last_memory_at: str | None = None


class HealthResponse(BaseModel):
    status: str
    total_memories: int
    model: str
    llm_configured: bool