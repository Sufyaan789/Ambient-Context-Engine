from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import Settings, get_settings
from app.database import DatabaseError, VectorDatabase
from app.logging_config import configure_logging
from app.routers import health, memory, refine, settings as settings_router
from app.security import RequestSizeLimitMiddleware, SlidingWindowRateLimiter
from app.services.llm_service import LLMService
from app.services.memory_service import MemoryService, SensitiveContentError
from app.services.retrieval_service import RetrievalService

logger = logging.getLogger(__name__)

ALLOWED_CORS_METHODS = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
ALLOWED_CORS_HEADERS = ["Authorization", "Content-Type", "Accept"]
EXPOSED_CORS_HEADERS = ["Retry-After"]


def create_app(
    settings: Settings | None = None,
    database: VectorDatabase | None = None,
    llm_service: LLMService | None = None,
) -> FastAPI:
    app_settings = settings or get_settings()
    app_settings.validate_runtime_security()
    configure_logging(app_settings.log_level)

    db = database or VectorDatabase(settings=app_settings)
    llm = llm_service or LLMService(settings=app_settings)
    retrieval = RetrievalService(database=db, settings=app_settings)
    memory_svc = MemoryService(database=db, llm_service=llm, settings=app_settings)
    rate_limiter = SlidingWindowRateLimiter(window_seconds=60)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        if app_settings.memory_retention_days is not None:
            try:
                await memory_svc.prune_expired_memories(
                    app_settings.memory_retention_days
                )
            except DatabaseError:
                logger.warning("Startup retention pruning skipped due to storage error.")
        logger.info(
            "ACE backend started (env=%s, auth_enabled=%s, retention_days=%s)",
            app_settings.app_env,
            app_settings.auth_enabled,
            app_settings.memory_retention_days,
        )
        yield

    application = FastAPI(
        title="Ambient Context Engine (ACE) API",
        version="0.2.0",
        lifespan=lifespan,
        docs_url=None if app_settings.is_production else "/docs",
        redoc_url=None if app_settings.is_production else "/redoc",
        openapi_url=None if app_settings.is_production else "/openapi.json",
    )

    application.state.settings = app_settings
    application.state.database = db
    application.state.llm_service = llm
    application.state.retrieval_service = retrieval
    application.state.memory_service = memory_svc
    application.state.rate_limiter = rate_limiter

    origins = app_settings.cors_origin_list
    if app_settings.is_production and ("*" in origins or not origins):
        raise ValueError(
            "Wildcard or empty CORS origins are forbidden in production."
        )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=app_settings.cors_allow_credentials,
        allow_methods=ALLOWED_CORS_METHODS,
        allow_headers=ALLOWED_CORS_HEADERS,
        expose_headers=EXPOSED_CORS_HEADERS,
    )
    application.add_middleware(
        RequestSizeLimitMiddleware,
        max_body_bytes=app_settings.max_request_body_bytes,
    )

    @application.exception_handler(DatabaseError)
    async def database_error_handler(
        request: Request, exc: DatabaseError
    ) -> JSONResponse:
        logger.error(
            "DatabaseError on %s %s: %s",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "Memory storage service is temporarily unavailable."},
        )

    @application.exception_handler(SensitiveContentError)
    async def sensitive_content_handler(
        request: Request, exc: SensitiveContentError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={"detail": str(exc)},
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        logger.error(
            "Unhandled error on %s %s: %s",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "An unexpected internal error occurred."},
        )

    application.include_router(health.router)
    application.include_router(refine.router)
    application.include_router(memory.router)
    application.include_router(settings_router.router)

    return application


app = create_app()