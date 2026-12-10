import type { RefinementMode } from './apiTypes';

export type SupportedPlatformId = 'chatgpt' | 'claude' | 'gemini';

export interface PlatformActivityRecord {
  lastSeenAt: string | null;
  lastIngestedAt: string | null;
}

export type PlatformActivityMap = Record<
  SupportedPlatformId,
  PlatformActivityRecord
>;

export interface ExtensionFeatureFlags {
  autoIngestEnabled: boolean;
  promptRefineEnabled: boolean;
}

export interface ConfigChangePayload {
  backendUrl?: string;
  refineMode?: RefinementMode;
  autoIngestEnabled?: boolean;
  promptRefineEnabled?: boolean;
  platformActivity?: PlatformActivityMap;
  apiAuthTokenConfigured?: boolean;
}

export interface BackendUrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
  warning?: string;
}

export const STORAGE_KEYS = {
  backendUrl: 'ace_backend_url',
  refineMode: 'ace_refine_mode',
  autoIngestEnabled: 'ace_auto_ingest_enabled',
  promptRefineEnabled: 'ace_prompt_refine_enabled',
  platformActivity: 'ace_platform_activity_v1',
  apiAuthToken: 'ace_api_auth_token',
} as const;

const DEFAULT_DEV_BACKEND_URL = '[http://127.0.0.1:8000](http://127.0.0.1:8000)';
const DEFAULT_REFINE_MODE: RefinementMode = 'balanced';

function isLocalHostname(hostname: string): boolean {
  const lowered = hostname.toLowerCase();
  return lowered === 'localhost' || lowered === '127.0.0.1' || lowered === '[::1]';
}

export function validateBackendUrl(
  rawUrl: string,
  options?: { isProduction?: boolean },
): BackendUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Backend URL cannot be empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid URL (e.g., [https://api.example.com](https://api.example.com)).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Backend URL must use http:// or https://.' };
  }

  const isProd = options?.isProduction ?? import.meta.env.PROD;
  const local = isLocalHostname(parsed.hostname);

  if (parsed.protocol === 'http:' && !local) {
    if (isProd) {
      return {
        valid: false,
        error:
          'Plain http:// is blocked for remote hosts in production builds. Use https://.',
      };
    }
    return {
      valid: true,
      normalizedUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
      warning:
        'Warning: Using plain http:// for a remote backend transmits prompts and tokens unencrypted.',
    };
  }

  if (isProd && local) {
    return {
      valid: true,
      normalizedUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
      warning:
        'Localhost host permissions are excluded in production builds; use your HTTPS deployment URL.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
  };
}

export function getDefaultBackendUrl(): string {
  const configured = import.meta.env.WXT_BACKEND_URL?.trim();
  if (configured) {
    const check = validateBackendUrl(configured, { isProduction: false });
    if (check.valid && check.normalizedUrl) {
      return check.normalizedUrl;
    }
  }
  return DEFAULT_DEV_BACKEND_URL;
}

export function getDefaultRefineMode(): RefinementMode {
  return DEFAULT_REFINE_MODE;
}

export async function getBackendUrl(): Promise<string> {
  const result = await browser.storage.local.get(STORAGE_KEYS.backendUrl);
  const stored = result[STORAGE_KEYS.backendUrl];
  if (typeof stored === 'string' && stored.trim()) {
    return stored.trim().replace(/\/+$/, '');
  }
  return getDefaultBackendUrl();
}

export async function setBackendUrl(url: string): Promise<string> {
  const check = validateBackendUrl(url);
  if (!check.valid || !check.normalizedUrl) {
    throw new Error(check.error ?? 'Invalid backend URL.');
  }
  await browser.storage.local.set({
    [STORAGE_KEYS.backendUrl]: check.normalizedUrl,
  });
  return check.normalizedUrl;
}

export async function resetBackendUrl(): Promise<string> {
  await browser.storage.local.remove(STORAGE_KEYS.backendUrl);
  return getDefaultBackendUrl();
}

export async function getApiAuthToken(): Promise<string> {
  const result = await browser.storage.local.get(STORAGE_KEYS.apiAuthToken);
  const stored = result[STORAGE_KEYS.apiAuthToken];
  return typeof stored === 'string' ? stored.trim() : '';
}

export async function setApiAuthToken(token: string): Promise<void> {
  const cleaned = token.trim();
  if (!cleaned) {
    await clearApiAuthToken();
    return;
  }
  await browser.storage.local.set({
    [STORAGE_KEYS.apiAuthToken]: cleaned,
  });
}

export async function clearApiAuthToken(): Promise<void> {
  await browser.storage.local.remove(STORAGE_KEYS.apiAuthToken);
}

export async function getRefineMode(): Promise<RefinementMode> {
  const result = await browser.storage.local.get(STORAGE_KEYS.refineMode);
  const stored = result[STORAGE_KEYS.refineMode];
  if (stored === 'balanced' || stored === 'detailed' || stored === 'minimal') {
    return stored;
  }
  return DEFAULT_REFINE_MODE;
}

export async function setRefineMode(mode: RefinementMode): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.refineMode]: mode });
}

export async function getAutoIngestEnabled(): Promise<boolean> {
  const result = await browser.storage.local.get(STORAGE_KEYS.autoIngestEnabled);
  const stored = result[STORAGE_KEYS.autoIngestEnabled];
  return typeof stored === 'boolean' ? stored : true;
}

export async function setAutoIngestEnabled(enabled: boolean): Promise<void> {
  await browser.storage.local.set({
    [STORAGE_KEYS.autoIngestEnabled]: enabled,
  });
}

export async function getPromptRefineEnabled(): Promise<boolean> {
  const result = await browser.storage.local.get(
    STORAGE_KEYS.promptRefineEnabled,
  );
  const stored = result[STORAGE_KEYS.promptRefineEnabled];
  return typeof stored === 'boolean' ? stored : true;
}

export async function setPromptRefineEnabled(enabled: boolean): Promise<void> {
  await browser.storage.local.set({
    [STORAGE_KEYS.promptRefineEnabled]: enabled,
  });
}

export async function getExtensionFeatureFlags(): Promise<ExtensionFeatureFlags> {
  const [autoIngestEnabled, promptRefineEnabled] = await Promise.all([
    getAutoIngestEnabled(),
    getPromptRefineEnabled(),
  ]);
  return { autoIngestEnabled, promptRefineEnabled };
}

function createEmptyPlatformActivity(): PlatformActivityMap {
  return {
    chatgpt: { lastSeenAt: null, lastIngestedAt: null },
    claude: { lastSeenAt: null, lastIngestedAt: null },
    gemini: { lastSeenAt: null, lastIngestedAt: null },
  };
}

function normalizePlatformActivity(raw: unknown): PlatformActivityMap {
  const base = createEmptyPlatformActivity();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  for (const id of ['chatgpt', 'claude', 'gemini'] as const) {
    const entry = obj[id];
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      base[id] = {
        lastSeenAt: typeof rec.lastSeenAt === 'string' ? rec.lastSeenAt : null,
        lastIngestedAt:
          typeof rec.lastIngestedAt === 'string' ? rec.lastIngestedAt : null,
      };
    }
  }
  return base;
}

export async function getPlatformActivity(): Promise<PlatformActivityMap> {
  const result = await browser.storage.local.get(STORAGE_KEYS.platformActivity);
  return normalizePlatformActivity(result[STORAGE_KEYS.platformActivity]);
}

export async function recordPlatformSeen(
  platform: SupportedPlatformId,
): Promise<void> {
  const map = await getPlatformActivity();
  map[platform] = {
    ...map[platform],
    lastSeenAt: new Date().toISOString(),
  };
  await browser.storage.local.set({ [STORAGE_KEYS.platformActivity]: map });
}

export async function recordPlatformIngested(
  platform: SupportedPlatformId,
): Promise<void> {
  const now = new Date().toISOString();
  const map = await getPlatformActivity();
  map[platform] = {
    lastSeenAt: map[platform].lastSeenAt ?? now,
    lastIngestedAt: now,
  };
  await browser.storage.local.set({ [STORAGE_KEYS.platformActivity]: map });
}

export function subscribeToConfigChanges(
  callback: (changes: ConfigChangePayload) => void,
): () => void {
  const listener = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ): void => {
    if (areaName !== 'local') {
      return;
    }

    const payload: ConfigChangePayload = {};
    let hasRelevantChange = false;

    const urlChange = changes[STORAGE_KEYS.backendUrl];
    if (urlChange !== undefined) {
      payload.backendUrl =
        typeof urlChange.newValue === 'string' && urlChange.newValue.trim()
          ? urlChange.newValue.trim()
          : getDefaultBackendUrl();
      hasRelevantChange = true;
    }

    const modeChange = changes[STORAGE_KEYS.refineMode];
    if (modeChange !== undefined) {
      const next = modeChange.newValue;
      payload.refineMode =
        next === 'balanced' || next === 'detailed' || next === 'minimal'
          ? next
          : DEFAULT_REFINE_MODE;
      hasRelevantChange = true;
    }

    const ingestChange = changes[STORAGE_KEYS.autoIngestEnabled];
    if (ingestChange !== undefined) {
      payload.autoIngestEnabled =
        typeof ingestChange.newValue === 'boolean'
          ? ingestChange.newValue
          : true;
      hasRelevantChange = true;
    }

    const refineChange = changes[STORAGE_KEYS.promptRefineEnabled];
    if (refineChange !== undefined) {
      payload.promptRefineEnabled =
        typeof refineChange.newValue === 'boolean'
          ? refineChange.newValue
          : true;
      hasRelevantChange = true;
    }

    const activityChange = changes[STORAGE_KEYS.platformActivity];
    if (activityChange !== undefined) {
      payload.platformActivity = normalizePlatformActivity(
        activityChange.newValue,
      );
      hasRelevantChange = true;
    }

    const tokenChange = changes[STORAGE_KEYS.apiAuthToken];
    if (tokenChange !== undefined) {
      payload.apiAuthTokenConfigured =
        typeof tokenChange.newValue === 'string' &&
        tokenChange.newValue.trim().length > 0;
      hasRelevantChange = true;
    }

    if (hasRelevantChange) {
      callback(payload);
    }
  };

  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}