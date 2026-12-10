import { chatgptAdapter } from './chatgpt';
import { claudeAdapter } from './claude';
import { geminiAdapter } from './gemini';
import type { PlatformAdapter } from './types';

export const PLATFORM_ADAPTERS: readonly PlatformAdapter[] = [
  chatgptAdapter,
  claudeAdapter,
  geminiAdapter,
];

export function detectPlatformAdapter(
  url: string | URL = window.location.href,
): PlatformAdapter | null {
  for (const adapter of PLATFORM_ADAPTERS) {
    if (adapter.matches(url)) {
      return adapter;
    }
  }
  return null;
}

export type {
  ConversationTurn,
  PlatformAdapter,
  PlatformId,
  PlatformSelectorRegistry,
  SelectorGroup,
} from './types';