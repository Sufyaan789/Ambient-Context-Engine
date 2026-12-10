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

const CLAUDE_HOST = 'claude.ai';

const NON_CONVERSATION_PREFIXES = [
  '/login',
  '/settings',
  '/upgrade',
  '/pricing',
  '/recents',
  '/chats',
  '/artifacts',
  '/billing',
  '/legal',
  '/onboarding',
  '/share',
];

const CLAUDE_SELECTORS: PlatformSelectorRegistry = {
  promptInput: {
    description: 'Claude ProseMirror chat composer',
    primary: [
      // Current Claude rich-text composer
      'div.ProseMirror[contenteditable="true"]',
      '[data-testid="chat-input"] [contenteditable="true"]',
      '[data-testid="chat-input"][contenteditable="true"]',
    ],
    fallbacks: [
      'fieldset div[contenteditable="true"][role="textbox"]',
      'fieldset textarea',
    ],
  },
  sendButton: {
    description: 'Composer send button',
    primary: [
      'button[aria-label="Send Message" i]',
      'button[aria-label="Send message" i]',
      'button[data-testid="send-button"]',
    ],
    fallbacks: [
      'fieldset button[type="submit"]',
      'button[aria-label*="Send" i]',
    ],
  },
  stopButton: {
    description: 'Visible stop-response button during streaming',
    primary: [
      'button[aria-label="Stop Response" i]',
      'button[aria-label="Stop response" i]',
      'button[data-testid="stop-button"]',
    ],
    fallbacks: [
      'button[aria-label*="Stop generating" i]',
      'button[aria-label="Stop" i]',
    ],
  },
  streamingIndicator: {
    description: 'Streaming state attribute on active Claude response turn',
    primary: [
      '[data-is-streaming="true"]',
    ],
    fallbacks: [
      '.is-streaming',
    ],
  },
  userMessage: {
    description: 'Rendered user turns in conversation order',
    primary: [
      '[data-testid="user-message"]',
    ],
    fallbacks: [
      '[data-testid="human-turn"]',
      '.font-user-message',
    ],
  },
  assistantMessage: {
    description: 'Rendered assistant turns in conversation order',
    primary: [
      // Claude wraps each assistant turn in a node carrying data-is-streaming="true|false"
      '[data-is-streaming]',
      '.font-claude-response',
    ],
    fallbacks: [
      '.font-claude-message',
      '[data-testid="assistant-message"]',
      '[data-testid="chat-message-content"]',
    ],
  },
  assistantTextContainer: {
    description: 'Primary markdown response container inside an assistant turn',
    primary: [
      '.standard-markdown',
      '.progressive-markdown',
      '.font-claude-response',
    ],
    fallbacks: [
      '.font-claude-message',
    ],
  },
  stripFromAssistant: {
    description: 'Thinking panels, action toolbars, artifact headers, and icons excluded from ingest',
    primary: [
      '[data-testid*="thinking"]',
      '[class*="thinking"]',
      '[data-testid*="action-bar"]',
      '[data-testid="artifact-block-header"]',
      'details',
      '[role="toolbar"]',
      'button',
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
      '#root',
    ],
  },
};

function matchesClaudeHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === CLAUDE_HOST || lower.endsWith(`.${CLAUDE_HOST}`);
}

function getConversationKeyFromUrl(url: URL): string {
  const chatMatch = url.pathname.match(/\/chat\/([^/?#]+)/);
  const chatId = chatMatch?.[1];
  if (chatId) {
    return `chat:${chatId}`;
  }

  const projectMatch = url.pathname.match(/\/project\/([^/?#]+)/);
  const projectId = projectMatch?.[1];
  if (projectId) {
    return `project:${projectId}`;
  }

  const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
  return normalizedPath === '/' || normalizedPath === '/new'
    ? 'new-chat'
    : normalizedPath;
}

function extractMessageId(assistantEl: HTMLElement): string | null {
  const directId =
    assistantEl.getAttribute('data-message-id')?.trim() ||
    assistantEl.id.trim();
  if (directId) {
    return directId;
  }

  const container = assistantEl.closest('[data-test-render-count]');
  const renderCount = container?.getAttribute('data-test-render-count')?.trim();
  return renderCount ? `render:${renderCount}` : null;
}

export const claudeAdapter: PlatformAdapter = {
  id: 'claude',
  selectors: CLAUDE_SELECTORS,

  matches(input: string | URL): boolean {
    const url = toUrl(input);
    return url !== null && matchesClaudeHost(url.hostname);
  },

  isConversationPage(input: string | URL): boolean {
    const url = toUrl(input);
    if (!url || !matchesClaudeHost(url.hostname)) {
      return false;
    }

    const path = url.pathname.replace(/\/+$/, '').toLowerCase() || '/';
    if (path === '/projects') {
      return false;
    }

    return !NON_CONVERSATION_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    );
  },

  isNewChatRoute(input: string | URL): boolean {
    const url = toUrl(input);
    if (!url) {
      return false;
    }
    const normalizedPath = url.pathname.replace(/\/+$/, '').toLowerCase() || '/';
    return (
      normalizedPath === '/' ||
      normalizedPath === '/new' ||
      /^\/project\/[^/]+$/.test(normalizedPath)
    );
  },

  getConversationKey(input: string | URL): string {
    const url = toUrl(input);
    return url ? getConversationKeyFromUrl(url) : 'unknown';
  },

  findPromptInput(target?: EventTarget | null): HTMLElement | null {
    return findPlatformPromptInput(CLAUDE_SELECTORS.promptInput, target);
  },

  isSendTrigger(target: EventTarget | null): boolean {
    return closestMatchingElement(target, CLAUDE_SELECTORS.sendButton) !== null;
  },

  isGenerating(): boolean {
    return (
      isAnyVisibleMatch(CLAUDE_SELECTORS.stopButton) ||
      isAnyVisibleMatch(CLAUDE_SELECTORS.streamingIndicator)
    );
  },

  getObserverRoot(): HTMLElement | null {
    return findFirstMatching(document, CLAUDE_SELECTORS.observerRoot);
  },

  extractLatestTurn(): ConversationTurn | null {
    const root = this.getObserverRoot() ?? document;
    const userMessages = queryDistinctElements(
      root,
      CLAUDE_SELECTORS.userMessage,
    );
    const assistantMessages = queryDistinctElements(
      root,
      CLAUDE_SELECTORS.assistantMessage,
      // Guard against broad wrapper matches that enclose a user message.
      (el) => el.querySelector('[data-testid="user-message"]') === null,
    );

    const pair = findLatestMessagePair(userMessages, assistantMessages);
    if (!pair) {
      return null;
    }

    const bodyNode =
      findFirstMatching(
        pair.assistantElement,
        CLAUDE_SELECTORS.assistantTextContainer,
      ) ?? pair.assistantElement;

    const assistantReply = extractSanitizedText(
      bodyNode,
      CLAUDE_SELECTORS.stripFromAssistant,
    );
    if (!assistantReply) {
      return null;
    }

    const userPrompt = pair.userElement
      ? extractSanitizedText(pair.userElement, CLAUDE_SELECTORS.stripFromAssistant)
      : '';

    return {
      userPrompt,
      assistantReply,
      messageId: extractMessageId(pair.assistantElement),
      conversationKey: this.getConversationKey(window.location.href),
    };
  },
};