import type {
  ApiErrorDetail,
  BackendSettingsResponse,
  BackendSettingsUpdateRequest,
  BulkDeleteResponse,
  ClearMemoriesResponse,
  HealthResponse,
  IngestRequest,
  IngestResponse,
  MemoryCreateRequest,
  MemoryDeleteResponse,
  MemoryItem,
  MemoryListParams,
  MemoryListResponse,
  MemorySearchParams,
  MemorySearchResponse,
  MemoryStatsResponse,
  MemoryUpdateRequest,
  RefineRequest,
  RefineResponse,
} from './apiTypes';
import { getApiAuthToken, getBackendUrl } from './config';

const DEFAULT_TIMEOUT_MS = 30_000;
const HEALTH_TIMEOUT_MS = 6_000;

export class ApiError extends Error {
  readonly status: number;
  readonly isTimeout: boolean;
  readonly isNetworkError: boolean;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    options: {
      status?: number;
      isTimeout?: boolean;
      isNetworkError?: boolean;
      retryAfterSeconds?: number;
    } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.isTimeout = options.isTimeout ?? false;
    this.isNetworkError = options.isNetworkError ?? false;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
  baseUrlOverride?: string;
  tokenOverride?: string;
  skipAuth?: boolean;
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const parsed = Number.parseInt(headerValue.trim(), 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return undefined;
}

async function requestJson<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const baseUrl = (options.baseUrlOverride ?? (await getBackendUrl())).replace(
    /\/+$/,
    '',
  );
  const url = `${baseUrl}${path}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (!options.skipAuth) {
    const token =
      options.tokenOverride !== undefined
        ? options.tokenOverride.trim()
        : await getApiAuthToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request timed out.', { isTimeout: true });
    }
    throw new ApiError('Unable to reach the ACE backend.', {
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let detail = `Request failed with status ${response.status}.`;
    try {
      const parsed = (await response.json()) as ApiErrorDetail;
      if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
        detail = parsed.detail.trim();
      }
    } catch {
      // Ignore non-JSON error bodies
    }

    throw new ApiError(detail, {
      status: response.status,
      retryAfterSeconds: parseRetryAfter(response.headers.get('Retry-After')),
    });
  }

  return (await response.json()) as T;
}

export const apiClient = {
  async checkHealth(baseUrlOverride?: string): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/health', {
      method: 'GET',
      timeoutMs: HEALTH_TIMEOUT_MS,
      baseUrlOverride,
      skipAuth: true,
    });
  },

  async refinePrompt(
    requestOrPrompt: RefineRequest | string,
    options?: Omit<RefineRequest, 'prompt'>,
  ): Promise<RefineResponse> {
    const payload: RefineRequest =
      typeof requestOrPrompt === 'string'
        ? { prompt: requestOrPrompt, ...options }
        : requestOrPrompt;

    return requestJson<RefineResponse>('/refine', {
      method: 'POST',
      body: payload,
    });
  },

  async ingestConversation(payload: IngestRequest): Promise<IngestResponse> {
    return requestJson<IngestResponse>('/ingest', {
      method: 'POST',
      body: payload,
    });
  },

  async listMemories(
    limitOrParams?: number | MemoryListParams,
    offsetArg?: number,
  ): Promise<MemoryListResponse> {
    const params: MemoryListParams =
      typeof limitOrParams === 'number'
        ? { limit: limitOrParams, offset: offsetArg ?? 0 }
        : limitOrParams ?? {};

    const search = new URLSearchParams();
    if (params.limit !== undefined) {
      search.set('limit', String(params.limit));
    }
    if (params.offset !== undefined) {
      search.set('offset', String(params.offset));
    }
    if (params.q?.trim()) {
      search.set('q', params.q.trim());
    }
    if (params.category) {
      search.set('category', params.category);
    }
    if (params.source_platform) {
      search.set('source_platform', params.source_platform);
    }

    const queryString = search.toString();
    return requestJson<MemoryListResponse>(
      `/memories${queryString ? `?${queryString}` : ''}`,
    );
  },

  async searchMemories(
    params: MemorySearchParams,
  ): Promise<MemorySearchResponse> {
    const search = new URLSearchParams({ q: params.q.trim() });
    if (params.category) {
      search.set('category', params.category);
    }
    if (params.source_platform) {
      search.set('source_platform', params.source_platform);
    }
    if (params.limit !== undefined) {
      search.set('limit', String(params.limit));
    }
    return requestJson<MemorySearchResponse>(
      `/memories/search?${search.toString()}`,
    );
  },

  async getMemory(memoryId: string): Promise<MemoryItem> {
    return requestJson<MemoryItem>(
      `/memories/${encodeURIComponent(memoryId)}`,
    );
  },

  async createMemory(payload: MemoryCreateRequest): Promise<MemoryItem> {
    return requestJson<MemoryItem>('/memories', {
      method: 'POST',
      body: payload,
    });
  },

  async updateMemory(
    memoryId: string,
    payload: MemoryUpdateRequest,
  ): Promise<MemoryItem> {
    return requestJson<MemoryItem>(
      `/memories/${encodeURIComponent(memoryId)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },

  async deleteMemory(memoryId: string): Promise<MemoryDeleteResponse> {
    return requestJson<MemoryDeleteResponse>(
      `/memories/${encodeURIComponent(memoryId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  async bulkDeleteMemories(ids: string[]): Promise<BulkDeleteResponse> {
    return requestJson<BulkDeleteResponse>('/memories/bulk-delete', {
      method: 'POST',
      body: { ids },
    });
  },

  async clearAllMemories(): Promise<ClearMemoriesResponse> {
    return requestJson<ClearMemoriesResponse>('/memories', {
      method: 'DELETE',
    });
  },

  async getStats(): Promise<MemoryStatsResponse> {
    return requestJson<MemoryStatsResponse>('/memories/stats');
  },

  async getBackendSettings(
    baseUrlOverride?: string,
    tokenOverride?: string,
  ): Promise<BackendSettingsResponse> {
    return requestJson<BackendSettingsResponse>('/settings', {
      baseUrlOverride,
      tokenOverride,
    });
  },

  async updateBackendSettings(
    payload: BackendSettingsUpdateRequest,
  ): Promise<BackendSettingsResponse> {
    return requestJson<BackendSettingsResponse>('/settings', {
      method: 'PATCH',
      body: payload,
    });
  },
};