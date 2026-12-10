import {
  closestMatchingElement,
  extractSanitizedText,
  findFirstMatching,
  findLatestMessagePair,
  findPlatformPromptInput,
  isAnyVisibleMatch,
  queryDistinctElements,
  toUrl,
} from './domHelpers';
import type {
  ConversationTurn,
  PlatformAdapter,
  PlatformSelectorRegistry,
} from './types';

const GEMINI_HOST = 'gemini.google.com';

const NON_CONVERSATION_PREFIXES = [
  '/settings',
  '/extensions',
  '/saved-info',
  '/updates',
  '/faq',
  '/privacy',
  '/share',
  '/gems/view',
  '/gems/create',
  '/gems/edit',
];

const GEMINI_SELECTORS: PlatformSelectorRegistry = {
  promptInput: {
    description: 'Gemini Angular rich-textarea / Quill editor composer',
    primary: [
      'rich-textarea .ql-editor[contenteditable="true"]',
      'div.ql-editor[contenteditable="true"][role="textbox"]',
      'rich-textarea [contenteditable="true"]',
    ],
    fallbacks: [
      '[aria-label*="Enter a prompt" i][contenteditable="true"]',
      'textarea[aria-label*="Enter a prompt" i]',
    ],
  },
  sendButton: {
    description: 'Gemini submit button',
    primary: [
      'button.send-button',
      'button[aria-label="Send message" i]',
      '.send-button-container button',
    ],
    fallbacks: [
      'button[aria-label*="Send" i]',
    ],
  },
  stopButton: {
    description: 'Visible stop-response control while Gemini is generating',
    primary: [
      'button.stop-button',
      'button[aria-label*="Stop response" i]',
      'button[aria-label*="Stop generating" i]',
    ],
    fallbacks: [
      'button[mattooltip*="Stop" i]',
      'button[aria-label="Stop" i]',
    ],
  },
  streamingIndicator: {
    description: 'Busy/loading indicators active during response streaming',
    primary: [
      'model-response[aria-busy="true"]',
      '.response-container[aria-busy="true"]',
      'bard-avatar[aria-busy="true"]',
    ],
    fallbacks: [
      'mat-progress-bar',
      '.loading-indicator',
    ],
  },
  userMessage: {
    description: 'Rendered user query elements in conversation order',
    primary: [
      'user-query',
      'user-query-content',
    ],
    fallbacks: [
      '[data-test-id="user-query"]',
      '.query-text',
    ],
  },
  assistantMessage: {
    description: 'Rendered model response elements in conversation order',
    primary: [
      'model-response',
    ],
    fallbacks: [
      'response-container',
      '[data-test-id="model-response"]',
      '.model-response-text',
    ],
  },
  assistantTextContainer: {
    description: 'Primary rendered markdown content inside a model-response',
    primary: [
      'message-content',
      '.markdown',
    ],
    fallbacks: [
      '.model-response-text',
      '.response-content',
    ],
  },
  stripFromAssistant: {
    description: 'Thought panels, action footers, sources, icons, and disclaimers stripped before ingest',
    primary: [
      'model-thoughts',
      '.thoughts-container',
      '[data-test-id*="thought"]',
      'mat-expansion-panel',
      'message-actions',
      'response-footer',
      '.response-actions',
      'sources-carousel',
      'tts-control',
      '[role="toolbar"]',
      'button',
    ],
    fallbacks: [
      'mat-icon',
      'svg',
      '.cdk-visually-hidden',
      '.sr-only',
      '.disclaimer',
      '[aria-hidden="true"]',
    ],
  },
  observerRoot: {
    description: 'Scoped container for DOM mutation observation',
    primary: [
      'chat-window',
      'main',
      '[role="main"]',
    ],
    fallbacks: [
      'bard-sidenav-content',
    ],
  },
};

function matchesGeminiHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === GEMINI_HOST || lower.endsWith(`.${GEMINI_HOST}`);
}

function stripAccountPrefix(pathname: string): string {
  return pathname.replace(/^\/u\/\d+(?=\/|$)/i, '') || '/';
}

function getConversationKeyFromUrl(url: URL): string {
  const cleanPath = stripAccountPrefix(url.pathname).replace(/\/+$/, '') || '/';

  const appMatch = cleanPath.match(/^\/app\/([^/?#]+)/);
  const appId = appMatch?.[1];
  if (appId) {
    return `app:${appId}`;
  }

  const gemConvMatch = cleanPath.match(/^\/gem\/([^/?#]+)\/([^/?#]+)/);
  const gemId = gemConvMatch?.[1];
  const convId = gemConvMatch?.[2];
  if (gemId && convId) {
    return `gem:${gemId}:${convId}`;
  }

  if (cleanPath === '/' || cleanPath === '/app') {
    return 'new-chat';
  }

  return cleanPath;
}

function extractMessageId(assistantEl: HTMLElement): string | null {
  const directId =
    assistantEl.getAttribute('data-response-id')?.trim() ||
    assistantEl.id.trim();
  if (directId) {
    return directId;
  }

  const container = assistantEl.closest('.conversation-container[id]');
  const containerId = container?.id.trim();
  return containerId || null;
}

export const geminiAdapter: PlatformAdapter = {
  id: 'gemini',
  selectors: GEMINI_SELECTORS,

  matches(input: string | URL): boolean {
    const url = toUrl(input);
    return url !== null && matchesGeminiHost(url.hostname);
  },

  isConversationPage(input: string | URL): boolean {
    const url = toUrl(input);
    if (!url || !matchesGeminiHost(url.hostname)) {
      return false;
    }

    const cleanPath = stripAccountPrefix(url.pathname)
      .replace(/\/+$/, '')
      .toLowerCase() || '/';

    return !NON_CONVERSATION_PREFIXES.some(
      (prefix) => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`),
    );
  },

  isNewChatRoute(input: string | URL): boolean {
    const url = toUrl(input);
    if (!url) {
      return false;
    }
    const cleanPath = stripAccountPrefix(url.pathname)
      .replace(/\/+$/, '')
      .toLowerCase() || '/';
    return (
      cleanPath === '/' ||
      cleanPath === '/app' ||
      /^\/gem\/[^/]+$/.test(cleanPath)
    );
  },

  getConversationKey(input: string | URL): string {
    const url = toUrl(input);
    return url ? getConversationKeyFromUrl(url) : 'unknown';
  },

  findPromptInput(target?: EventTarget | null): HTMLElement | null {
    return findPlatformPromptInput(GEMINI_SELECTORS.promptInput, target);
  },

  isSendTrigger(target: EventTarget | null): boolean {
    return closestMatchingElement(target, GEMINI_SELECTORS.sendButton) !== null;
  },

  isGenerating(): boolean {
    return (
      isAnyVisibleMatch(GEMINI_SELECTORS.stopButton) ||
      isAnyVisibleMatch(GEMINI_SELECTORS.streamingIndicator)
    );
  },

  getObserverRoot(): HTMLElement | null {
    return findFirstMatching(document, GEMINI_SELECTORS.observerRoot);
  },

  extractLatestTurn(): ConversationTurn | null {
    const root = this.getObserverRoot() ?? document;
    const userMessages = queryDistinctElements(
      root,
      GEMINI_SELECTORS.userMessage,
    );
    const assistantMessages = queryDistinctElements(
      root,
      GEMINI_SELECTORS.assistantMessage,
    );

    const pair = findLatestMessagePair(userMessages, assistantMessages);
    if (!pair) {
      return null;
    }

    const bodyNode =
      findFirstMatching(
        pair.assistantElement,
        GEMINI_SELECTORS.assistantTextContainer,
      ) ?? pair.assistantElement;

    const assistantReply = extractSanitizedText(
      bodyNode,
      GEMINI_SELECTORS.stripFromAssistant,
    );
    if (!assistantReply) {
      return null;
    }

    const userPrompt = pair.userElement
      ? extractSanitizedText(pair.userElement, GEMINI_SELECTORS.stripFromAssistant)
      : '';

    return {
      userPrompt,
      assistantReply,
      messageId: extractMessageId(pair.assistantElement),
      conversationKey: this.getConversationKey(window.location.href),
    };
  },
};