from __future__ import annotations

from pydantic import BaseModel, Field, model_validator

from app.models.refine import RefinementMode


class BackendSettingsResponse(BaseModel):
    default_refine_mode: RefinementMode
    retrieval_top_k: int
    retrieval_min_relevance_score: float
    retrieval_max_context_chars: int
    ingest_min_confidence: float
    ingest_max_facts_per_turn: int


class BackendSettingsUpdateRequest(BaseModel):
    default_refine_mode: RefinementMode | None = None
    retrieval_top_k: int | None = Field(default=None, ge=1, le=20)
    retrieval_min_relevance_score: float | None = Field(default=None, ge=0.0, le=1.0)
    retrieval_max_context_chars: int | None = Field(default=None, ge=200, le=8000)
    ingest_min_confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    ingest_max_facts_per_turn: int | None = Field(default=None, ge=1, le=20)

    @model_validator(mode="after")
    def require_any_field(self) -> BackendSettingsUpdateRequest:
        if all(
            value is None
            for value in (
                self.default_refine_mode,
                self.retrieval_top_k,
                self.retrieval_min_relevance_score,
                self.retrieval_max_context_chars,
                self.ingest_min_confidence,
                self.ingest_max_facts_per_turn,
            )
        ):
            raise ValueError("Provide at least one setting field to update.")
        return self