from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

RefinementMode = Literal["balanced", "detailed", "minimal"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    app_env: str = Field(default="development")
    log_level: str = Field(default="INFO")
    backend_host: str = Field(default="127.0.0.1")
    backend_port: int = Field(default=8000, ge=1, le=65535)

    allowed_origins: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000",
        validation_alias=AliasChoices("ALLOWED_ORIGINS", "CORS_ORIGINS"),
    )
    cors_allow_credentials: bool = Field(default=False)
    trust_proxy_headers: bool = Field(default=False)

    auth_enabled: bool = Field(default=False)
    api_auth_token: str = Field(default="")

    max_request_body_bytes: int = Field(default=65_536, ge=256, le=10_485_760)
    rate_limit_refine_per_minute: int = Field(default=20, ge=1, le=600)
    rate_limit_ingest_per_minute: int = Field(default=30, ge=1, le=600)

    groq_api_key: str = Field(default="")
    groq_model: str = Field(default="qwen/qwen3.8-27b")
    groq_temperature: float = Field(default=0.3, ge=0.0, le=2.0)
    groq_timeout_seconds: float = Field(default=25.0, ge=1.0, le=120.0)
    groq_max_retries: int = Field(default=2, ge=0, le=5)

    chroma_db_path: str = Field(default="./chroma_db")
    chroma_collection_name: str = Field(default="ace_memories")

    retrieval_top_k: int = Field(default=5, ge=1, le=20)
    retrieval_max_distance: float | None = Field(default=None)
    retrieval_min_relevance_score: float = Field(default=0.25, ge=0.0, le=1.0)
    retrieval_personal_min_relevance_score: float = Field(
        default=0.50, ge=0.0, le=1.0
    )
    retrieval_max_context_chars: int = Field(default=1800, ge=50, le=10_000)

    default_refine_mode: RefinementMode = Field(default="balanced")

    ingest_max_response_chars: int = Field(default=6000, ge=500, le=50_000)
    ingest_min_confidence: float = Field(default=0.65, ge=0.0, le=1.0)
    ingest_dedup_max_distance: float = Field(default=0.18, ge=0.0, le=2.0)
    ingest_max_facts_per_turn: int = Field(default=8, ge=1, le=20)
    memory_retention_days: int | None = Field(default=None)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        init_kwargs = getattr(init_settings, "init_kwargs", {})
        if str(init_kwargs.get("app_env", "")).strip().lower() == "test":
            return (init_settings,)
        return (init_settings, env_settings, dotenv_settings, file_secret_settings)

    @field_validator("retrieval_max_distance", "memory_retention_days", mode="before")
    @classmethod
    def empty_str_to_none(cls, value: object) -> object:
        if value == "" or value is None:
            return None
        return value

    @field_validator("default_refine_mode", mode="before")
    @classmethod
    def normalize_refine_mode(cls, value: object) -> str:
        if isinstance(value, str):
            lowered = value.strip().lower()
            if lowered in {"balanced", "detailed", "minimal"}:
                return lowered
        return "balanced"

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]

    @model_validator(mode="after")
    def _validate_on_init(self) -> Settings:
        self.validate_runtime_security()
        return self

    def validate_runtime_security(self) -> None:
        origins = self.cors_origin_list
        if self.cors_allow_credentials and "*" in origins:
            raise ValueError(
                "ALLOWED_ORIGINS cannot contain '*' when CORS_ALLOW_CREDENTIALS=true."
            )

        if self.is_production:
            if not origins or "*" in origins:
                raise ValueError(
                    "ALLOWED_ORIGINS must list explicit origins without '*' in production."
                )
            if not self.auth_enabled:
                raise ValueError(
                    "AUTH_ENABLED must be true when APP_ENV=production."
                )
            if len(self.api_auth_token.strip()) < 32:
                raise ValueError(
                    "API_AUTH_TOKEN must be at least 32 characters when APP_ENV=production."
                )
            if not self.groq_api_key.strip():
                raise ValueError(
                    "GROQ_API_KEY must be configured when APP_ENV=production."
                )


@lru_cache
def get_settings() -> Settings:
    return Settings()