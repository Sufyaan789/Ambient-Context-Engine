import { apiClient, ApiError } from '../utils/apiClient';
import {
  getAutoIngestEnabled,
  getPromptRefineEnabled,
  getRefineMode,
} from '../utils/config';
import { createLogger } from '../utils/logger';
import {
  isExtensionMessage,
  type ExtensionErrorCode,
  type ExtensionMessage,
  type ExtensionResponse,
} from '../utils/messages';

const log = createLogger('background');

function mapApiError<T>(err: unknown): ExtensionResponse<T> {
  if (err instanceof ApiError) {
    if (err.isTimeout || err.status === 504) {
      return {
        ok: false,
        code: 'TIMEOUT',
        status: err.status || 504,
        error: 'ACE timed out waiting for the backend. Original prompt kept.',
      };
    }
    if (err.isNetworkError) {
      return {
        ok: false,
        code: 'NETWORK',
        error: 'ACE backend is unreachable. Check your connection in Settings.',
      };
    }
    if (err.status === 401 || err.status === 403) {
      return {
        ok: false,
        code: 'AUTH',
        status: err.status,
        error:
          'ACE authentication failed. Add or update your API token in Settings.',
      };
    }
    if (err.status === 413) {
      return {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        status: 413,
        error: 'Prompt exceeds the backend size limit. Shorten it and try again.',
      };
    }
    if (err.status === 429) {
      const waitHint = err.retryAfterSeconds
        ? ` Try again in ${err.retryAfterSeconds}s.`
        : ' Try again shortly.';
      return {
        ok: false,
        code: 'RATE_LIMIT',
        status: 429,
        retryAfterSeconds: err.retryAfterSeconds,
        error: `ACE rate limit reached.${waitHint}`,
      };
    }
    if (err.status === 503) {
      return {
        ok: false,
        code: 'SERVER_UNAVAILABLE',
        status: 503,
        error: 'ACE storage or LLM service is temporarily unavailable.',
      };
    }
    return {
      ok: false,
      code: 'HTTP',
      status: err.status,
      error: err.message || `Backend error (HTTP ${err.status}).`,
    };
  }

  return {
    ok: false,
    code: 'UNKNOWN',
    error: 'Unexpected extension error.',
  };
}

async function handleMessage(
  message: ExtensionMessage,
): Promise<ExtensionResponse<unknown>> {
  if (message.type === 'REFINE_PROMPT') {
    const enabled = await getPromptRefineEnabled();
    if (!enabled) {
      return {
        ok: false,
        code: 'INVALID_MESSAGE',
        error: 'Inline prompt refinement is currently disabled in ACE Settings.',
      };
    }

    try {
      const mode = message.payload.mode ?? (await getRefineMode());
      const data = await apiClient.refinePrompt({
        prompt: message.payload.prompt,
        mode,
        top_k: message.payload.top_k,
        categories: message.payload.categories,
      });
      log.info('Refine succeeded', {
        mode,
        memoriesUsed: data.memories_used,
        fallbackUsed: data.fallback_used,
      });
      return { ok: true, data };
    } catch (err) {
      const mapped = mapApiError(err);
      log.warn('Refine failed', { code: mapped.ok ? 'OK' : mapped.code });
      return mapped;
    }
  }

  if (message.type === 'INGEST_MEMORY') {
    const enabled = await getAutoIngestEnabled();
    if (!enabled) {
      return {
        ok: true,
        data: {
          facts_stored: [],
          memories_stored: [],
          skipped_duplicates: 0,
          skipped_low_confidence: 0,
          skipped_sensitive: 0,
          status: 'paused',
        },
      };
    }

    try {
      const data = await apiClient.ingestConversation({
        user_prompt: message.payload.user_prompt,
        llm_response: message.payload.llm_response,
        source_url: message.payload.source_url,
      });
      log.info('Ingest completed', {
        status: data.status,
        factsStored: data.facts_stored.length,
        skippedSensitive: data.skipped_sensitive ?? 0,
      });
      return { ok: true, data };
    } catch (err) {
      const mapped = mapApiError(err);
      log.warn('Ingest failed', { code: mapped.ok ? 'OK' : mapped.code });
      return mapped;
    }
  }

  const fallbackCode: ExtensionErrorCode = 'INVALID_MESSAGE';
  return {
    ok: false,
    code: fallbackCode,
    error: 'Unsupported message type.',
  };
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    if (!isExtensionMessage(rawMessage)) {
      return false;
    }

    void handleMessage(rawMessage)
      .then((response) => {
        sendResponse(response);
      })
      .catch(() => {
        sendResponse({
          ok: false,
          code: 'UNKNOWN',
          error: 'Background handler failed.',
        } satisfies ExtensionResponse<never>);
      });

    // Required in Chromium MV3 so the message channel remains open for async sendResponse.
    return true;
  });
});