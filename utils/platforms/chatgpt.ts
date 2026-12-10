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

const CHATGPT_HOSTS = new Set(['chatgpt.com', 'chat.openai.com']);

const NON_CONVERSATION_PREFIXES = [
  '/auth',
  '/login',
  '/signup',
  '/pricing',
  '/settings',
  '/explore',
  '/share',
  '/account',
  '/legal',
  '/policies',
  '/status',
  '/apps',
  '/library',
  '/sora',
];

const CHATGPT_SELECTORS: PlatformSelectorRegistry = {
  promptInput: {
    description: 'ChatGPT main composer (ProseMirror contenteditable or legacy textarea)',
    primary: [
      // Current ChatGPT ProseMirror composer root
      '#prompt-textarea',
      'div.ProseMirror[contenteditable="true"][id="prompt-textarea"]',
    ],
    fallbacks: [
      // Composer form textbox fallback if ID changes
      'form [contenteditable="true"][role="textbox"]',
      'form textarea[data-id="root"]',
      'main form textarea',
    ],
  },
  sendButton: {
    description: 'Composer submit button',
    primary: [
      'button[data-testid="send-button"]',
      'button[aria-label*="Send prompt" i]',
    ],
    fallbacks: [
      'button[aria-label="Send" i]',
      'form button[type="submit"]',
    ],
  },
  stopButton: {
    description: 'Visible stop-streaming button while assistant is generating',
    primary: [
      'button[data-testid="stop-button"]',
      'button[aria-label*="Stop streaming" i]',
    ],
    fallbacks: [
      'button[aria-label*="Stop generating" i]',
      'button[aria-label="Stop" i]',
    ],
  },
  streamingIndicator: {
    description: 'Streaming cursor/class present during active token generation',
    primary: [
      '[data-message-author-role="assistant"] .result-streaming',
    ],
    fallbacks: [
      '[data-message-author-role="assistant"] [data-is-streaming="true"]',
      '.streaming-animation',
    ],
  },
  userMessage: {
    description: 'Rendered user message containers in chronological order',
    primary: [
      '[data-message-author-role="user"]',
    ],
    fallbacks: [
      'article[data-testid^="conversation-turn-"] [data-message-author-role="user"]',
    ],
  },
  assistantMessage: {
    description: 'Rendered assistant message containers in chronological order',
    primary: [
      '[data-message-author-role="assistant"]',
    ],
    fallbacks: [
      'article[data-testid^="conversation-turn-"] [data-message-author-role="assistant"]',
    ],
  },
  assistantTextContainer: {
    description: 'Primary markdown body inside an assistant message',
    primary: [
      '.markdown',
      '[class*="markdown"]',
    ],
    fallbacks: [
      '.whitespace-pre-wrap',
    ],
  },
  stripFromAssistant: {
    description: 'UI chrome, reasoning disclosures, and action controls removed before ingest',
    primary: [
      'button',
      '[role="toolbar"]',
      '[data-testid*="copy"]',
      '[data-testid*="turn-action"]',
      '[data-testid*="good-response"]',
      '[data-testid*="bad-response"]',
      '[data-testid*="reasoning"]',
      '[data-testid*="thought"]',
      'details',
    ],
    fallbacks: [
      '.sr-only',
      'svg',
      '[aria-hidden="true"]',
    ],
  },
  observerRoot: {
    description: 'Scoped container for DOM mutation observation',
    primary: [
      'main',
      '[role="main"]',
    ],
    fallbacks: [
      '#__next',
    ],
  },
};

function matchesChatGptHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  for (const host of CHATGPT_HOSTS) {
    if (lower === host || lower.endsWith(`.${host}`)) {
      return true;
    }
  }
  return false;
}

function getConversationKeyFromUrl(url: URL): string {
  const threadMatch = url.pathname.match(/\/c\/([^/?#]+)/);
  const threadId = threadMatch?.[1];
  if (threadId) {
    return `c:${threadId}`;
  }

  const gptMatch = url.pathname.match(/\/g\/([^/?#]+)/);
  const gptId = gptMatch?.[1];
  if (gptId) {
    return `g:${gptId}`;
  }

  const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
  return normalizedPath === '/' ? 'new-chat' : normalizedPath;
}

function extractMessageId(assistantEl: HTMLElement): string | null {
  const directId = assistantEl.getAttribute('data-message-id')?.trim();
  if (directId) {
    return directId;
  }

  const turnArticle = assistantEl.closest('article[data-testid]');
  const turnTestId = turnArticle?.getAttribute('data-testid')?.trim();
  return turnTestId || null;
}

export const chatgptAdapter: PlatformAdapter = {
  id: 'chatgpt',
  selectors: CHATGPT_SELECTORS,

  matches(input: string | URL): boolean {
    const url = toUrl(input);
    return url !== null && matchesChatGptHost(url.hostname);
  },

  isConversationPage(input: string | URL): boolean {
    const url = toUrl(input);
    if (!url || !matchesChatGptHost(url.hostname)) {
      return false;
    }

    const path = url.pathname.toLowerCase();
    return !NON_CONVERSATION_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    );
  },

  isNewChatRoute(input: string | URL): boolean {
    const url = toUrl(input);
    if (!url) {
      return false;
    }
    const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
    return normalizedPath === '/' || /^\/g\/[^/]+$/.test(normalizedPath);
  },

  getConversationKey(input: string | URL): string {
    const url = toUrl(input);
    return url ? getConversationKeyFromUrl(url) : 'unknown';
  },

  findPromptInput(target?: EventTarget | null): HTMLElement | null {
    return findPlatformPromptInput(CHATGPT_SELECTORS.promptInput, target);
  },

  isSendTrigger(target: EventTarget | null): boolean {
    return closestMatchingElement(target, CHATGPT_SELECTORS.sendButton) !== null;
  },

  isGenerating(): boolean {
    return (
      isAnyVisibleMatch(CHATGPT_SELECTORS.stopButton) ||
      isAnyVisibleMatch(CHATGPT_SELECTORS.streamingIndicator)
    );
  },

  getObserverRoot(): HTMLElement | null {
    return findFirstMatching(document, CHATGPT_SELECTORS.observerRoot);
  },

  extractLatestTurn(): ConversationTurn | null {
    const root = this.getObserverRoot() ?? document;
    const userMessages = queryDistinctElements(
      root,
      CHATGPT_SELECTORS.userMessage,
    );
    const assistantMessages = queryDistinctElements(
      root,
      CHATGPT_SELECTORS.assistantMessage,
    );

    const pair = findLatestMessagePair(userMessages, assistantMessages);
    if (!pair) {
      return null;
    }

    const bodyNode =
      findFirstMatching(
        pair.assistantElement,
        CHATGPT_SELECTORS.assistantTextContainer,
      ) ?? pair.assistantElement;

    const assistantReply = extractSanitizedText(
      bodyNode,
      CHATGPT_SELECTORS.stripFromAssistant,
    );
    if (!assistantReply) {
      return null;
    }

    const userPrompt = pair.userElement
      ? extractSanitizedText(pair.userElement, CHATGPT_SELECTORS.stripFromAssistant)
      : '';

    return {
      userPrompt,
      assistantReply,
      messageId: extractMessageId(pair.assistantElement),
      conversationKey: this.getConversationKey(window.location.href),
    };
  },
};