from __future__ import annotations

from fastapi import Request

from app.config import Settings
from app.database import VectorDatabase
from app.security import SlidingWindowRateLimiter, require_auth
from app.services.llm_service import LLMService
from app.services.memory_service import MemoryService
from app.services.retrieval_service import RetrievalService


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_database(request: Request) -> VectorDatabase:
    return request.app.state.database


def get_llm_service(request: Request) -> LLMService:
    return request.app.state.llm_service


def get_retrieval_service(request: Request) -> RetrievalService:
    return request.app.state.retrieval_service


def get_memory_service(request: Request) -> MemoryService:
    return request.app.state.memory_service


def get_rate_limiter(request: Request) -> SlidingWindowRateLimiter:
    return request.app.state.rate_limiter


__all__ = [
    "get_app_settings",
    "get_database",
    "get_llm_service",
    "get_retrieval_service",
    "get_memory_service",
    "get_rate_limiter",
    "require_auth",
]