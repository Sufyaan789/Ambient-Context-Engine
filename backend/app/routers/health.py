from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.database import DatabaseError, VectorDatabase
from app.dependencies import get_database, get_llm_service
from app.models.memory import HealthResponse
from app.services.llm_service import LLMService

logger = logging.getLogger(__name__)
router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check(
    database: VectorDatabase = Depends(get_database),
    llm_service: LLMService = Depends(get_llm_service),
) -> HealthResponse | JSONResponse:
    """Public liveness/readiness endpoint; never exposes secrets or stack traces."""
    try:
        total_memories = await run_in_threadpool(database.count)
    except (DatabaseError, Exception) as exc:
        logger.error("Health check database probe failed: %s", type(exc).__name__)
        degraded = HealthResponse(
            status="degraded",
            total_memories=0,
            model=llm_service.model,
            llm_configured=llm_service.is_configured,
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=degraded.model_dump(),
        )

    return HealthResponse(
        status="ok",
        total_memories=total_memories,
        model=llm_service.model,
        llm_configured=llm_service.is_configured,
    )