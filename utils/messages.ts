import type {
  IngestResponse,
  RefineResponse,
  RefinementMode,
} from './apiTypes';

export type ExtensionErrorCode =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP'
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'PAYLOAD_TOO_LARGE'
  | 'SERVER_UNAVAILABLE'
  | 'INVALID_MESSAGE'
  | 'UNKNOWN';

export interface RefinePromptMessage {
  type: 'REFINE_PROMPT';
  payload: {
    prompt: string;
    mode?: RefinementMode;
    top_k?: number;
    categories?: string[];
  };
}

export interface IngestMemoryMessage {
  type: 'INGEST_MEMORY';
  payload: {
    user_prompt: string;
    llm_response: string;
    source_url: string;
  };
}

export type ExtensionMessage = RefinePromptMessage | IngestMemoryMessage;

export type ExtensionResponse<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      error: string;
      code: ExtensionErrorCode;
      status?: number;
      retryAfterSeconds?: number;
    };

export type RefineMessageResponse = ExtensionResponse<RefineResponse>;
export type IngestMessageResponse = ExtensionResponse<IngestResponse>;

export function isExtensionMessage(value: unknown): value is ExtensionMessage {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.type === 'REFINE_PROMPT') {
    const payload = candidate.payload as Record<string, unknown> | undefined;
    return Boolean(payload && typeof payload.prompt === 'string');
  }
  if (candidate.type === 'INGEST_MEMORY') {
    const payload = candidate.payload as Record<string, unknown> | undefined;
    return Boolean(
      payload &&
        typeof payload.user_prompt === 'string' &&
        typeof payload.llm_response === 'string' &&
        typeof payload.source_url === 'string',
    );
  }
  return false;
}

function isBaseResponse(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.ok !== 'boolean') {
    return false;
  }
  if (obj.ok) {
    return 'data' in obj;
  }
  return typeof obj.error === 'string' && typeof obj.code === 'string';
}

export function isRefineMessageResponse(
  value: unknown,
): value is RefineMessageResponse {
  return isBaseResponse(value);
}

export function isIngestMessageResponse(
  value: unknown,
): value is IngestMessageResponse {
  return isBaseResponse(value);
}