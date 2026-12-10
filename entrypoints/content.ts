import {
  getExtensionFeatureFlags,
  recordPlatformIngested,
  recordPlatformSeen,
  subscribeToConfigChanges,
  type SupportedPlatformId,
} from '../utils/config';
import { readPromptText, writePromptText } from '../utils/editor';
import { buildTurnKey, IngestionGuard } from '../utils/ingestionGuard';
import { createLogger } from '../utils/logger';
import {
  isIngestMessageResponse,
  isRefineMessageResponse,
  type ExtensionErrorCode,
} from '../utils/messages';
import { detectPlatformAdapter } from '../utils/platforms';
import type {
  ConversationTurn,
  PlatformAdapter,
} from '../utils/platforms/types';
import { StatusToastController } from '../utils/statusToast';

const log = createLogger('content');

const STABILITY_MS = 700;
const CAPTURE_POLL_MS = 500;
const CAPTURE_MAX_WAIT_MS = 90_000;
const URL_POLL_MS = 1_000;

function isSupportedPlatform(id: string): id is SupportedPlatformId {
  return id === 'chatgpt' || id === 'claude' || id === 'gemini';
}

function findFocusedEditableFallback(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return null;
  }
  if (
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLInputElement
  ) {
    return active;
  }
  if (active.isContentEditable) {
    return active;
  }
  const closestEditable = active.closest<HTMLElement>(
    '[contenteditable="true"]',
  );
  return closestEditable ?? null;
}

function formatRefineToastError(
  code: ExtensionErrorCode,
  fallbackMessage: string,
  retryAfterSeconds?: number,
): string {
  switch (code) {
    case 'AUTH':
      return 'ACE token required — open Extension Settings to add your API token.';
    case 'PAYLOAD_TOO_LARGE':
      return 'Prompt is too large for ACE refinement. Original text kept.';
    case 'RATE_LIMIT':
      return retryAfterSeconds
        ? `ACE rate limit reached — retry in ${retryAfterSeconds}s.`
        : 'ACE rate limit reached — try again shortly.';
    case 'TIMEOUT':
      return 'ACE timed out — original prompt kept.';
    case 'SERVER_UNAVAILABLE':
      return 'ACE backend service temporarily unavailable.';
    case 'NETWORK':
      return 'ACE backend offline — original prompt kept.';
    default:
      return fallbackMessage || 'ACE could not refine prompt.';
  }
}

export default defineContentScript({
  matches: [
    'https://chatgpt.com/*',
    'https://*.chatgpt.com/*',
    'https://chat.openai.com/*',
    'https://claude.ai/*',
    'https://*.claude.ai/*',
    'https://gemini.google.com/*',
  ],
  runAt: 'document_idle',

  async main(ctx) {
    const detectedAdapter = detectPlatformAdapter(window.location.href);
    if (!detectedAdapter) {
      return;
    }

    const adapter: PlatformAdapter = detectedAdapter;
    const platformId = adapter.id;
    const toast = new StatusToastController();
    const guard = new IngestionGuard();
    await guard.init();

    let flags = await getExtensionFeatureFlags();
    let isRefining = false;
    let pendingCaptureTimer: number | null = null;
    let urlPollTimer: number | null = null;
    let lastKnownUrl = window.location.href;
    let hasPendingSubmission = false;

    if (isSupportedPlatform(platformId)) {
      void recordPlatformSeen(platformId);
    }

    const unsubscribeConfig = subscribeToConfigChanges((changes) => {
      if (typeof changes.autoIngestEnabled === 'boolean') {
        flags = { ...flags, autoIngestEnabled: changes.autoIngestEnabled };
      }
      if (typeof changes.promptRefineEnabled === 'boolean') {
        flags = { ...flags, promptRefineEnabled: changes.promptRefineEnabled };
      }
    });

    function clearPendingCapture(): void {
      if (pendingCaptureTimer !== null) {
        window.clearInterval(pendingCaptureTimer);
        pendingCaptureTimer = null;
      }
    }

    function seedExistingConversationBaseline(): void {
      if (hasPendingSubmission || adapter.isNewChatRoute(window.location.href)) {
        return;
      }
      const latest = adapter.extractLatestTurn();
      if (!latest || !latest.userPrompt || !latest.assistantReply) {
        return;
      }
      const key = buildTurnKey({
        platform: platformId,
        conversationKey: latest.conversationKey,
        messageId: latest.messageId,
        userPrompt: latest.userPrompt,
        assistantReply: latest.assistantReply,
      });
      guard.seedBaseline(key);
    }

    function scheduleTurnCapture(): void {
      if (!flags.autoIngestEnabled || ctx.isInvalid) {
        return;
      }

      hasPendingSubmission = true;
      clearPendingCapture();

      const startedAt = Date.now();
      let lastReplySnapshot = '';
      let stableSince = 0;

      pendingCaptureTimer = window.setInterval(() => {
        if (ctx.isInvalid || !flags.autoIngestEnabled) {
          hasPendingSubmission = false;
          clearPendingCapture();
          return;
        }

        if (Date.now() - startedAt > CAPTURE_MAX_WAIT_MS) {
          hasPendingSubmission = false;
          clearPendingCapture();
          return;
        }

        if (adapter.isGenerating()) {
          stableSince = 0;
          return;
        }

        const latest = adapter.extractLatestTurn();
        if (
          !latest ||
          !latest.userPrompt.trim() ||
          !latest.assistantReply.trim()
        ) {
          stableSince = 0;
          return;
        }

        if (latest.assistantReply !== lastReplySnapshot) {
          lastReplySnapshot = latest.assistantReply;
          stableSince = Date.now();
          return;
        }

        if (stableSince === 0 || Date.now() - stableSince < STABILITY_MS) {
          return;
        }

        hasPendingSubmission = false;
        clearPendingCapture();
        void ingestCompletedTurn(latest);
      }, CAPTURE_POLL_MS);
    }

    async function ingestCompletedTurn(turn: ConversationTurn): Promise<void> {
      if (!flags.autoIngestEnabled || ctx.isInvalid) {
        return;
      }

      const key = buildTurnKey({
        platform: platformId,
        conversationKey: turn.conversationKey,
        messageId: turn.messageId,
        userPrompt: turn.userPrompt,
        assistantReply: turn.assistantReply,
      });

      if (guard.hasProcessed(key) || guard.isInFlight(key)) {
        return;
      }
      if (!guard.tryAcquire(key)) {
        return;
      }

      try {
        const response: unknown = await browser.runtime.sendMessage({
          type: 'INGEST_MEMORY',
          payload: {
            user_prompt: turn.userPrompt,
            llm_response: turn.assistantReply,
            source_url: window.location.href,
          },
        });

        if (isIngestMessageResponse(response) && response.ok) {
          await guard.markProcessed(key);
          if (isSupportedPlatform(platformId)) {
            void recordPlatformIngested(platformId);
          }
          log.info('Captured turn', {
            platform: platformId,
            factsStored: response.data.facts_stored.length,
          });
        } else if (isIngestMessageResponse(response) && !response.ok) {
          log.warn('Background ingest skipped', {
            platform: platformId,
            code: response.code,
          });
        }
      } catch {
        log.warn('Background ingest transport failed', {
          platform: platformId,
        });
      } finally {
        guard.release(key);
      }
    }

    async function handleInlineRefine(event: KeyboardEvent): Promise<void> {
      if (!flags.promptRefineEnabled || isRefining) {
        return;
      }

      const input =
        adapter.findPromptInput(event.target) ?? findFocusedEditableFallback();
      if (!input) {
        return;
      }

      const originalPrompt = readPromptText(input).trim();
      if (!originalPrompt) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      isRefining = true;
      toast.showLoading('Refining prompt with ACE...');

      try {
        const response: unknown = await browser.runtime.sendMessage({
          type: 'REFINE_PROMPT',
          payload: {
            prompt: originalPrompt,
          },
        });

        if (!isRefineMessageResponse(response)) {
          toast.showError('Unexpected response from ACE.');
          return;
        }

        if (!response.ok) {
          toast.showError(
            formatRefineToastError(
              response.code,
              response.error,
              response.retryAfterSeconds,
            ),
          );
          return;
        }

        const nextPrompt = response.data.optimized_prompt.trim();
        if (!nextPrompt) {
          toast.showError('ACE returned an empty prompt — original kept.');
          return;
        }

        writePromptText(input, nextPrompt);
        const used = response.data.memories_used;
        toast.showSuccess(
          used > 0
            ? `Refined with ${used} ${used === 1 ? 'memory' : 'memories'}`
            : 'Prompt refined (no matching memories)',
        );
      } catch {
        toast.showError('ACE failed to communicate with background service.');
      } finally {
        isRefining = false;
      }
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter') {
        return;
      }

      const isAltPressed =
        event.altKey ||
        (typeof event.getModifierState === 'function' &&
          event.getModifierState('AltGraph'));

      if (isAltPressed && !event.ctrlKey && !event.metaKey) {
        void handleInlineRefine(event);
        return;
      }

      if (
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.isComposing
      ) {
        const input = adapter.findPromptInput(event.target);
        if (input && readPromptText(input).trim()) {
          scheduleTurnCapture();
        }
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (adapter.isSendTrigger(event.target)) {
        scheduleTurnCapture();
      }
    };

    const handleLocationChange = (): void => {
      const currentUrl = window.location.href;
      if (currentUrl === lastKnownUrl) {
        return;
      }
      lastKnownUrl = currentUrl;
      if (!hasPendingSubmission) {
        seedExistingConversationBaseline();
      }
    };

    ctx.addEventListener(window, 'keydown', onKeyDown, { capture: true });
    ctx.addEventListener(window, 'pointerdown', onPointerDown, {
      capture: true,
    });
    ctx.addEventListener(window, 'wxt:locationchange', handleLocationChange);

    urlPollTimer = window.setInterval(handleLocationChange, URL_POLL_MS);
    seedExistingConversationBaseline();

    ctx.onInvalidated(() => {
      unsubscribeConfig();
      clearPendingCapture();
      if (urlPollTimer !== null) {
        window.clearInterval(urlPollTimer);
        urlPollTimer = null;
      }
      toast.destroy();
    });
  },
});