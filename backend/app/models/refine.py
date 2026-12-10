from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

RefinementMode = Literal["balanced", "detailed", "minimal"]


class RetrievedMemory(BaseModel):
    id: str
    content: str
    category: str = "general"
    source_platform: str = "unknown"
    confidence: float = 1.0
    distance: float | None = None
    relevance_score: float = 0.0
    created_at: str | None = None


class RefineRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=8000)
    top_k: int | None = Field(default=None, ge=1, le=20)
    mode: RefinementMode | None = Field(default=None)
    categories: list[str] | None = Field(default=None)

    @field_validator("prompt")
    @classmethod
    def strip_prompt(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Prompt cannot be empty.")
        return cleaned


class RefineResponse(BaseModel):
    original_prompt: str
    optimized_prompt: str
    mode: RefinementMode
    retrieved_memories: list[RetrievedMemory]
    memories_used: int
    retrieved_context: list[str]
    fallback_used: bool = False