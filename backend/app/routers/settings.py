from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from app.config import Settings
from app.dependencies import get_app_settings, require_auth
from app.models.settings import (
    BackendSettingsResponse,
    BackendSettingsUpdateRequest,
)

router = APIRouter(tags=["settings"], dependencies=[Depends(require_auth)])


def _to_response(settings: Settings) -> BackendSettingsResponse:
    return BackendSettingsResponse(
        default_refine_mode=settings.default_refine_mode,
        retrieval_top_k=settings.retrieval_top_k,
        retrieval_min_relevance_score=settings.retrieval_min_relevance_score,
        retrieval_max_context_chars=settings.retrieval_max_context_chars,
        ingest_min_confidence=settings.ingest_min_confidence,
        ingest_max_facts_per_turn=settings.ingest_max_facts_per_turn,
    )


@router.get("/settings", response_model=BackendSettingsResponse)
async def get_runtime_settings(
    settings: Settings = Depends(get_app_settings),
) -> BackendSettingsResponse:
    return _to_response(settings)


@router.patch("/settings", response_model=BackendSettingsResponse)
async def update_runtime_settings(
    payload: BackendSettingsUpdateRequest,
    settings: Settings = Depends(get_app_settings),
) -> BackendSettingsResponse:
    updates = payload.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide at least one safe runtime setting to update.",
        )

    for field_name, value in updates.items():
        setattr(settings, field_name, value)

    return _to_response(settings)