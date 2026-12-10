export type PlatformId = 'chatgpt' | 'claude' | 'gemini';

export interface SelectorGroup {
  /** Preferred selectors ordered from most specific/stable to broader. */
  readonly primary: readonly string[];
  /** Fallback selectors used only when no primary selector matches. */
  readonly fallbacks: readonly string[];
  /** Short note describing what DOM element(s) this group targets. */
  readonly description: string;
}

export interface PlatformSelectorRegistry {
  readonly promptInput: SelectorGroup;
  readonly sendButton: SelectorGroup;
  readonly stopButton: SelectorGroup;
  readonly streamingIndicator: SelectorGroup;
  readonly userMessage: SelectorGroup;
  readonly assistantMessage: SelectorGroup;
  readonly assistantTextContainer: SelectorGroup;
  readonly stripFromAssistant: SelectorGroup;
  readonly observerRoot: SelectorGroup;
}

export interface ConversationTurn {
  readonly userPrompt: string;
  readonly assistantReply: string;
  readonly messageId: string | null;
  readonly conversationKey: string;
}

export interface PlatformAdapter {
  readonly id: PlatformId;
  readonly selectors: PlatformSelectorRegistry;
  matches(url: string | URL): boolean;
  isConversationPage(url: string | URL): boolean;
  isNewChatRoute(url: string | URL): boolean;
  getConversationKey(url: string | URL): string;
  findPromptInput(target?: EventTarget | null): HTMLElement | null;
  isSendTrigger(target: EventTarget | null): boolean;
  isGenerating(): boolean;
  getObserverRoot(): HTMLElement | null;
  extractLatestTurn(): ConversationTurn | null;
}