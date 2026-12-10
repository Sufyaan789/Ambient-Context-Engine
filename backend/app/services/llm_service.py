from __future__ import annotations

import asyncio
import json
import logging
import random
import re
from collections.abc import Sequence
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_groq import ChatGroq
from pydantic import ValidationError

from app.config import Settings, get_settings
from app.models.memory import ExtractedMemoryCandidate, normalize_category
from app.models.refine import RefinementMode, RetrievedMemory
from app.services.retrieval_service import format_memory_for_context

logger = logging.getLogger(__name__)


class LLMNotConfiguredError(RuntimeError):
    """Raised when the LLM provider credentials are missing."""


class LLMInvocationError(RuntimeError):
    """Raised when the upstream LLM provider call fails."""


class LLMRateLimitError(LLMInvocationError):
    """Raised when the upstream LLM provider returns HTTP 429 after retries."""

    def __init__(self, message: str, *, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class LLMTimeoutError(LLMInvocationError):
    """Raised when the upstream LLM provider call exceeds groq_timeout_seconds."""


EXTRACT_SYSTEM_PROMPT = """You are a precise long-term memory extraction engine for an AI assistant.
Extract ONLY durable, reusable facts about the user, their tech stack, ongoing projects, technical decisions, coding conventions, tools, project requirements, or long-term goals from the conversation turn.

Rules:
- Ignore transient debugging output, generic trivia, one-off answers, filler, passwords, API keys, tokens, and secrets.
- Return a JSON array of objects, each with:
  - "content": concise standalone factual statement
  - "category": one of ["user_preference", "coding_preference", "tech_stack", "ongoing_project", "technical_decision", "coding_convention", "tool", "project_requirement", "long_term_goal", "context", "general"]
  - "confidence": float between 0.0 and 1.0
- If no durable facts exist, return [].
- Output ONLY valid JSON with no markdown or commentary.
"""

MODE_INSTRUCTIONS: dict[RefinementMode, str] = {
    "balanced": (
        "Mode: BALANCED.\n"
        "Improve clarity, specificity, and structure while injecting directly relevant stored memories. "
        "Keep the rewritten prompt concise and roughly proportional to the original request."
    ),
    "detailed": (
        "Mode: DETAILED.\n"
        "Expand the prompt with directly relevant stored context, technical constraints, preferences, "
        "and concrete requirements supported by the retrieved memories. Organize clearly for high-signal AI execution."
    ),
    "minimal": (
        "Mode: MINIMAL.\n"
        "Make only the smallest necessary clarifications and targeted context additions from the retrieved memories. "
        "Preserve the user's original wording and brevity as closely as possible."
    ),
}

REFINE_SYSTEM_PROMPT = """You are an expert prompt optimizer for Ambient Context Engine (ACE).
Your ONLY job is to rewrite the user's raw prompt so another AI model can give a more accurate, context-aware answer.

Strict Rules:
1. Preserve the user's original intention and request type.
2. Make vague requirements more specific ONLY when directly supported by the retrieved memories.
3. Incorporate relevant technical constraints, preferences, and useful context from prior conversations; ignore any retrieved memory that is not relevant to the prompt.
4. Improve clarity and structure without unnecessarily expanding simple prompts.
5. NEVER invent requirements, libraries, constraints, or facts that are not supported by either the raw prompt or the retrieved memories.
6. NEVER answer the user's question, NEVER explain your changes, and NEVER add preambles such as "Here is the refined prompt:".
7. Output ONLY the rewritten prompt text.
"""

_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", flags=re.IGNORECASE | re.DOTALL)
_UNCLOSED_THINK_RE = re.compile(r"<think>.*$", flags=re.IGNORECASE | re.DOTALL)
_CODE_FENCE_RE = re.compile(r"^```(?:[a-zA-Z0-9_-]+)?\s*\n?(.*?)\n?```$", flags=re.DOTALL)


def _extract_message_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and isinstance(block.get("text"), str):
                parts.append(block["text"])
        return "\n".join(parts)
    return str(content or "")


def _extract_status_code(exc: Exception) -> int | None:
    direct = getattr(exc, "status_code", None)
    if isinstance(direct, int):
        return direct
    response = getattr(exc, "response", None)
    resp_status = getattr(response, "status_code", None)
    if isinstance(resp_status, int):
        return resp_status
    return None


def _extract_retry_after(exc: Exception) -> int | None:
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None)
    if not headers:
        return None
    raw = headers.get("retry-after") or headers.get("Retry-After")
    if raw is None:
        return None
    try:
        return max(1, int(float(str(raw).strip())))
    except ValueError:
        return None


def _is_transient_error(exc: Exception, status_code: int | None) -> bool:
    if status_code is not None and 500 <= status_code < 600:
        return True
    name = type(exc).__name__.lower()
    return any(
        token in name
        for token in ("connection", "apiconnection", "internalserver", "serviceunavailable")
    )


class LLMService:
    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._client: ChatGroq | None = None

    @property
    def is_configured(self) -> bool:
        return bool(self._settings.groq_api_key and self._settings.groq_api_key.strip())

    @property
    def model(self) -> str:
        return self._settings.groq_model

    def _get_client(self) -> ChatGroq:
        if not self.is_configured:
            raise LLMNotConfiguredError("GROQ_API_KEY is not configured.")
        if self._client is None:
            self._client = ChatGroq(
                api_key=self._settings.groq_api_key,
                model=self._settings.groq_model,
                temperature=self._settings.groq_temperature,
                timeout=self._settings.groq_timeout_seconds,
                max_retries=0,
            )
        return self._client

    @staticmethod
    def _compute_backoff(attempt: int) -> float:
        base = min(0.5 * (2**attempt), 8.0)
        return base + random.uniform(0.0, 0.25)

    async def _invoke_with_retry(
        self,
        messages: list[SystemMessage | HumanMessage],
        *,
        operation: str,
    ) -> Any:
        client = self._get_client()
        max_retries = self._settings.groq_max_retries
        timeout_seconds = self._settings.groq_timeout_seconds

        for attempt in range(max_retries + 1):
            try:
                return await asyncio.wait_for(
                    client.ainvoke(messages),
                    timeout=timeout_seconds,
                )
            except (asyncio.TimeoutError, TimeoutError) as exc:
                logger.warning(
                    "Groq %s timed out (attempt %d/%d, timeout=%.1fs)",
                    operation,
                    attempt + 1,
                    max_retries + 1,
                    timeout_seconds,
                )
                if attempt >= max_retries:
                    raise LLMTimeoutError("Upstream LLM request timed out.") from exc
                await asyncio.sleep(self._compute_backoff(attempt))
            except Exception as exc:
                status_code = _extract_status_code(exc)
                if status_code == 429:
                    retry_after = _extract_retry_after(exc)
                    logger.warning(
                        "Groq %s rate limited (HTTP 429, attempt %d/%d, retry_after=%s)",
                        operation,
                        attempt + 1,
                        max_retries + 1,
                        retry_after,
                    )
                    if attempt >= max_retries:
                        raise LLMRateLimitError(
                            "Upstream LLM rate limit exceeded.",
                            retry_after=retry_after,
                        ) from exc
                    delay = (
                        min(float(retry_after), 10.0)
                        if retry_after is not None
                        else self._compute_backoff(attempt)
                    )
                    await asyncio.sleep(delay)
                    continue

                if _is_transient_error(exc, status_code) and attempt < max_retries:
                    logger.warning(
                        "Groq %s transient failure (status=%s, attempt %d/%d)",
                        operation,
                        status_code,
                        attempt + 1,
                        max_retries + 1,
                    )
                    await asyncio.sleep(self._compute_backoff(attempt))
                    continue

                logger.error(
                    "Groq %s failed permanently (status=%s, error=%s)",
                    operation,
                    status_code,
                    type(exc).__name__,
                )
                raise LLMInvocationError("Upstream LLM invocation failed.") from exc

        raise LLMInvocationError("Upstream LLM invocation failed.")

    @staticmethod
    def clean_response_text(text: str) -> str:
        cleaned = _THINK_BLOCK_RE.sub("", text or "")
        cleaned = _UNCLOSED_THINK_RE.sub("", cleaned)
        cleaned = cleaned.strip()

        fence_match = _CODE_FENCE_RE.match(cleaned)
        if fence_match:
            cleaned = fence_match.group(1).strip()

        return cleaned

    @staticmethod
    def parse_json_payload(text: str) -> Any:
        cleaned = LLMService.clean_response_text(text)
        if not cleaned:
            return []
        try:
            return json.loads(cleaned)
        except json.JSONDecodeError:
            for open_ch, close_ch in (("[", "]"), ("{", "}")):
                start = cleaned.find(open_ch)
                end = cleaned.rfind(close_ch)
                if start != -1 and end > start:
                    try:
                        return json.loads(cleaned[start : end + 1])
                    except json.JSONDecodeError:
                        continue
            return []

    @classmethod
    def parse_extracted_memories(cls, text: str) -> list[ExtractedMemoryCandidate]:
        payload = cls.parse_json_payload(text)
        if isinstance(payload, dict):
            payload = payload.get("memories") or payload.get("facts") or []
        if not isinstance(payload, list):
            return []

        candidates: list[ExtractedMemoryCandidate] = []
        for item in payload:
            if isinstance(item, str) and item.strip():
                candidates.append(
                    ExtractedMemoryCandidate(
                        content=item.strip(),
                        category="general",
                        confidence=0.7,
                    )
                )
                continue

            if not isinstance(item, dict):
                continue

            raw_content = str(item.get("content") or item.get("fact") or "").strip()
            if not raw_content:
                continue

            raw_category = item.get("category", "general")
            raw_confidence = item.get("confidence", 0.75)

            try:
                candidates.append(
                    ExtractedMemoryCandidate(
                        content=raw_content,
                        category=normalize_category(str(raw_category)),
                        confidence=raw_confidence,
                    )
                )
            except (ValidationError, ValueError, TypeError):
                continue

        return candidates

    async def extract_memories(
        self,
        user_prompt: str,
        llm_response: str,
    ) -> list[ExtractedMemoryCandidate]:
        max_chars = self._settings.ingest_max_response_chars
        truncated_response = llm_response[:max_chars]

        human_content = (
            f"User Prompt:\n{user_prompt.strip()}\n\n"
            f"Assistant Response:\n{truncated_response.strip()}"
        )

        response = await self._invoke_with_retry(
            [
                SystemMessage(content=EXTRACT_SYSTEM_PROMPT),
                HumanMessage(content=human_content),
            ],
            operation="extract",
        )
        raw_text = _extract_message_text(response.content)
        return self.parse_extracted_memories(raw_text)

    @staticmethod
    def build_refine_messages(
        raw_prompt: str,
        retrieved_context: Sequence[RetrievedMemory | str],
        mode: RefinementMode = "balanced",
    ) -> list[SystemMessage | HumanMessage]:
        mode_guidance = MODE_INSTRUCTIONS.get(mode, MODE_INSTRUCTIONS["balanced"])
        system_prompt = f"{REFINE_SYSTEM_PROMPT}\n{mode_guidance}"

        formatted_lines: list[str] = []
        for item in retrieved_context:
            if isinstance(item, RetrievedMemory):
                formatted_lines.append(format_memory_for_context(item))
            elif isinstance(item, str) and item.strip():
                formatted_lines.append(f"- {item.strip()}")

        if formatted_lines:
            context_block = "\n".join(formatted_lines)
            human_prompt = (
                f"Retrieved Memories:\n{context_block}\n\n"
                f"Original User Prompt:\n{raw_prompt.strip()}\n\n"
                "Rewrite the prompt now. Output ONLY the rewritten prompt text."
            )
        else:
            human_prompt = (
                "Retrieved Memories:\nNone.\n\n"
                "No stored memories matched this prompt. Refine the prompt for clarity and structure "
                "using ONLY the original user request without inventing any new requirements or context.\n\n"
                f"Original User Prompt:\n{raw_prompt.strip()}\n\n"
                "Rewrite the prompt now. Output ONLY the rewritten prompt text."
            )

        return [
            SystemMessage(content=system_prompt),
            HumanMessage(content=human_prompt),
        ]

    async def refine_prompt(
        self,
        raw_prompt: str,
        retrieved_context: Sequence[RetrievedMemory | str],
        *,
        mode: RefinementMode = "balanced",
    ) -> str:
        messages = self.build_refine_messages(raw_prompt, retrieved_context, mode=mode)
        response = await self._invoke_with_retry(messages, operation="refine")

        cleaned = self.clean_response_text(_extract_message_text(response.content))
        if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in {'"', "'"}:
            cleaned = cleaned[1:-1].strip()

        return cleaned or raw_prompt.strip()