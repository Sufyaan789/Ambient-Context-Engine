from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.dependencies import get_memory_service, require_auth
from app.models.memory import (
    BulkDeleteRequest,
    BulkDeleteResponse,
    ClearMemoriesResponse,
    IngestRequest,
    IngestResponse,
    MemoryCreateRequest,
    MemoryDeleteResponse,
    MemoryItem,
    MemoryListResponse,
    MemorySearchResponse,
    MemoryStatsResponse,
    MemoryUpdateRequest,
)
from app.security import create_rate_limit_dependency
from app.services.llm_service import (
    LLMInvocationError,
    LLMNotConfiguredError,
    LLMRateLimitError,
    LLMTimeoutError,
)
from app.services.memory_service import (
    MemoryNotFoundError,
    MemoryService,
    SensitiveContentError,
)

router = APIRouter(tags=["memories"], dependencies=[Depends(require_auth)])

ingest_rate_limit = create_rate_limit_dependency(
    bucket="ingest",
    limit_selector=lambda s: s.rate_limit_ingest_per_minute,
)


@router.post(
    "/ingest",
    response_model=IngestResponse,
    dependencies=[Depends(ingest_rate_limit)],
)
async def ingest_conversation(
    payload: IngestRequest,
    memory_service: MemoryService = Depends(get_memory_service),
) -> IngestResponse:
    try:
        return await memory_service.ingest_conversation(
            user_prompt=payload.user_prompt,
            llm_response=payload.llm_response,
            source_url=payload.source_url,
        )
    except LLMTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Memory extraction timed out waiting for the LLM provider.",
        ) from exc
    except LLMRateLimitError as exc:
        headers = (
            {"Retry-After": str(exc.retry_after)}
            if exc.retry_after is not None
            else None
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Upstream LLM rate limit reached. Please retry shortly.",
            headers=headers,
        ) from exc
    except LLMNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LLM provider is not configured on the backend.",
        ) from exc
    except LLMInvocationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to extract memories from the LLM provider.",
        ) from exc


@router.get("/memories", response_model=MemoryListResponse)
async def list_memories(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=500),
    category: str | None = Query(default=None, max_length=64),
    source_platform: str | None = Query(default=None, max_length=32),
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemoryListResponse:
    memories, total = await memory_service.list_memories(
        limit=limit,
        offset=offset,
        q=q,
        category=category,
        source_platform=source_platform,
    )
    return MemoryListResponse(memories=memories, total=total)


@router.post(
    "/memories",
    response_model=MemoryItem,
    status_code=status.HTTP_201_CREATED,
)
async def create_memory(
    payload: MemoryCreateRequest,
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemoryItem:
    try:
        return await memory_service.create_memory(payload)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc


@router.delete("/memories", response_model=ClearMemoriesResponse)
async def clear_all_memories(
    memory_service: MemoryService = Depends(get_memory_service),
) -> ClearMemoriesResponse:
    return await memory_service.clear_all_memories()


# Static /memories/* routes MUST stay registered BEFORE /memories/{memory_id}.
@router.get("/memories/stats", response_model=MemoryStatsResponse)
async def get_memory_stats(
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemoryStatsResponse:
    return await memory_service.get_stats()


@router.get("/memories/search", response_model=MemorySearchResponse)
async def search_memories(
    q: str = Query(..., min_length=1, max_length=500),
    category: str | None = Query(default=None, max_length=64),
    source_platform: str | None = Query(default=None, max_length=32),
    limit: int = Query(default=20, ge=1, le=100),
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemorySearchResponse:
    memories = await memory_service.search_memories(
        q=q,
        category=category,
        source_platform=source_platform,
        limit=limit,
    )
    return MemorySearchResponse(memories=memories, total=len(memories), query=q)


@router.post("/memories/bulk-delete", response_model=BulkDeleteResponse)
async def bulk_delete_memories(
    payload: BulkDeleteRequest,
    memory_service: MemoryService = Depends(get_memory_service),
) -> BulkDeleteResponse:
    return await memory_service.bulk_delete_memories(payload.ids)


@router.get("/memories/{memory_id}", response_model=MemoryItem)
async def get_memory(
    memory_id: str,
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemoryItem:
    try:
        return await memory_service.get_memory(memory_id)
    except MemoryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc


@router.patch("/memories/{memory_id}", response_model=MemoryItem)
async def update_memory(
    memory_id: str,
    payload: MemoryUpdateRequest,
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemoryItem:
    if payload.content is None and payload.category is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide at least one field (content or category) to update.",
        )
    try:
        return await memory_service.update_memory(memory_id, payload)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except MemoryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc


@router.delete("/memories/{memory_id}", response_model=MemoryDeleteResponse)
async def delete_memory(
    memory_id: str,
    memory_service: MemoryService = Depends(get_memory_service),
) -> MemoryDeleteResponse:
    try:
        deleted_id = await memory_service.delete_memory(memory_id)
        return MemoryDeleteResponse(deleted_id=deleted_id, status="deleted")
    except MemoryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc