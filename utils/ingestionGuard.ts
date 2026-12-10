import { browser } from 'wxt/browser';
import type { Logger } from './logger';
import type { PlatformId } from './platforms/types';

const STORAGE_KEY = 'ace_ingested_turns_v1';
const MAX_PERSISTED_KEYS = 250;

export interface TurnKeyInput {
  readonly platform: PlatformId;
  readonly conversationKey: string;
  readonly messageId?: string | null;
  readonly userPrompt: string;
  readonly assistantReply: string;
}

export function normalizeForHash(text: string): string {
  return text
    .replace(/\u200B|\u200C|\u200D|\uFEFF/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Deterministic 64-bit hash (two independent 32-bit FNV-1a passes) rendered as
 * a 16-char hex digest. Synchronous and environment-independent.
 */
function hash64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);

    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }

  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function buildTurnKey(input: TurnKeyInput): string {
  const normalizedPrompt = normalizeForHash(input.userPrompt);
  const normalizedReply = normalizeForHash(input.assistantReply);
  const messageIdPart = input.messageId ? input.messageId.trim() : '';

  const canonical = [
    input.platform,
    input.conversationKey.trim(),
    messageIdPart,
    normalizedPrompt,
    normalizedReply,
  ].join('\u001F');

  return `v1:${input.platform}:${hash64Hex(canonical)}`;
}

/**
 * Bounded LRU turn deduplication tracker backed by `browser.storage.local`
 * with an in-memory fallback and concurrent in-flight locking.
 */
export class IngestionGuard {
  private readonly processedLru = new Set<string>();
  private readonly baselineSessionKeys = new Set<string>();
  private readonly inFlightKeys = new Set<string>();
  private readonly maxEntries: number;
  private readonly logger?: Logger;
  private initialized = false;

  constructor(options?: { maxEntries?: number; logger?: Logger }) {
    this.maxEntries = options?.maxEntries ?? MAX_PERSISTED_KEYS;
    this.logger = options?.logger;
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }

    try {
      const stored = await browser.storage.local.get(STORAGE_KEY);
      const raw = stored[STORAGE_KEY];
      if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (typeof entry === 'string' && entry.length > 0) {
            this.touchLru(entry);
          }
        }
      }
      this.logger?.debug('Loaded persisted ingestion guard cache', {
        entries: this.processedLru.size,
      });
    } catch (error) {
      this.logger?.warn('Failed to load ingestion guard storage; using memory-only fallback', {
        reason: error instanceof Error ? error.message : 'unknown',
      });
    } finally {
      this.initialized = true;
    }
  }

  hasProcessed(key: string): boolean {
    return this.processedLru.has(key) || this.baselineSessionKeys.has(key);
  }

  isInFlight(key: string): boolean {
    return this.inFlightKeys.has(key);
  }

  /**
   * Marks an already-present historical turn as seen for this session without
   * writing to persistent storage.
   */
  seedBaseline(key: string): void {
    this.baselineSessionKeys.add(key);
  }

  /**
   * Atomically locks a turn key for ingestion. Returns `false` if the turn was
   * already processed, seeded as baseline, or is currently in-flight.
   */
  tryAcquire(key: string): boolean {
    if (this.hasProcessed(key) || this.inFlightKeys.has(key)) {
      return false;
    }
    this.inFlightKeys.add(key);
    return true;
  }

  release(key: string): void {
    this.inFlightKeys.delete(key);
  }

  async markProcessed(key: string): Promise<void> {
    this.inFlightKeys.delete(key);
    this.touchLru(key);
    await this.persist();
  }

  private touchLru(key: string): void {
    if (this.processedLru.has(key)) {
      this.processedLru.delete(key);
    }
    this.processedLru.add(key);

    while (this.processedLru.size > this.maxEntries) {
      const oldest = this.processedLru.values().next().value;
      if (typeof oldest !== 'string') {
        break;
      }
      this.processedLru.delete(oldest);
    }
  }

  private async persist(): Promise<void> {
    try {
      await browser.storage.local.set({
        [STORAGE_KEY]: Array.from(this.processedLru),
      });
    } catch (error) {
      this.logger?.warn('Failed to persist ingestion guard cache', {
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }
}