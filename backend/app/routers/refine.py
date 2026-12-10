from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from starlette.concurrency import run_in_threadpool

from app.config import Settings
from app.dependencies import (
    get_app_settings,
    get_llm_service,
    get_retrieval_service,
    require_auth,
)
from app.models.refine import RefineRequest, RefineResponse
from app.security import create_rate_limit_dependency
from app.services.llm_service import (
    LLMInvocationError,
    LLMNotConfiguredError,
    LLMRateLimitError,
    LLMService,
    LLMTimeoutError,
)
from app.services.retrieval_service import RetrievalService

logger = logging.getLogger(__name__)
router = APIRouter(tags=["refine"])

refine_rate_limit = create_rate_limit_dependency(
    bucket="refine",
    limit_selector=lambda s: s.rate_limit_refine_per_minute,
)


@router.post(
    "/refine",
    response_model=RefineResponse,
    dependencies=[Depends(require_auth), Depends(refine_rate_limit)],
)
async def refine_prompt(
    payload: RefineRequest,
    settings: Settings = Depends(get_app_settings),
    retrieval_service: RetrievalService = Depends(get_retrieval_service),
    llm_service: LLMService = Depends(get_llm_service),
) -> RefineResponse:
    if not llm_service.is_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LLM provider is not configured on the backend.",
        )

    effective_mode = payload.mode or settings.default_refine_mode
    effective_top_k = payload.top_k or settings.retrieval_top_k

    retrieved_memories = await run_in_threadpool(
        retrieval_service.retrieve_memories,
        payload.prompt,
        top_k=effective_top_k,
        categories=payload.categories,
    )
    retrieved_context = [memory.content for memory in retrieved_memories]
    fallback_used = len(retrieved_memories) == 0

    try:
        optimized = await llm_service.refine_prompt(
            payload.prompt,
            retrieved_memories,
            mode=effective_mode,
        )
    except LLMTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Prompt refinement timed out waiting for the LLM provider.",
        ) from exc
    except LLMRateLimitError as exc:
        headers = (
            {"Retry-After": str(exc.retry_after)}
            if exc.retry_after is not None
            else None
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Upstream LLM rate limit reached. Please try again shortly.",
            headers=headers,
        ) from exc
    except LLMNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LLM provider is not configured on the backend.",
        ) from exc
    except LLMInvocationError as exc:
        logger.warning(
            "Refine upstream invocation failed (mode=%s, memories=%d)",
            effective_mode,
            len(retrieved_memories),
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to optimize prompt with the LLM provider.",
        ) from exc

    return RefineResponse(
        original_prompt=payload.prompt,
        optimized_prompt=optimized,
        mode=effective_mode,
        retrieved_memories=retrieved_memories,
        memories_used=len(retrieved_memories),
        retrieved_context=retrieved_context,
        fallback_used=fallback_used,
    )