import type { SelectorGroup } from './types';

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
]);

export function toUrl(input: string | URL): URL | null {
  if (input instanceof URL) {
    return input;
  }

  try {
    return new URL(input);
  } catch {
    return null;
  }
}

export function allSelectors(group: SelectorGroup): readonly string[] {
  return [...group.primary, ...group.fallbacks];
}

export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) {
    return false;
  }

  if (el.getAttribute('aria-hidden') === 'true') {
    return false;
  }

  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.opacity === '0'
  ) {
    return false;
  }

  return el.getClientRects().length > 0;
}

export function isEditableInput(el: HTMLElement): boolean {
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }

  if (el instanceof HTMLInputElement) {
    const allowed = el.type === 'text' || el.type === 'search' || el.type === '';
    return allowed && !el.disabled && !el.readOnly;
  }

  if (
    el.isContentEditable ||
    el.getAttribute('contenteditable') === 'true' ||
    el.getAttribute('contenteditable') === 'plaintext-only'
  ) {
    return el.getAttribute('aria-disabled') !== 'true';
  }

  return false;
}

export function matchesAnySelector(
  el: Element,
  selectors: readonly string[],
): boolean {
  for (const selector of selectors) {
    try {
      if (el.matches(selector)) {
        return true;
      }
    } catch {
      // Ignore invalid or unsupported selectors on older engines.
    }
  }
  return false;
}

export function closestMatchingElement(
  target: EventTarget | null,
  group: SelectorGroup,
): HTMLElement | null {
  if (!(target instanceof Node)) {
    return null;
  }

  const startEl =
    target instanceof HTMLElement ? target : target.parentElement;
  if (!startEl) {
    return null;
  }

  for (const selector of allSelectors(group)) {
    try {
      const match = startEl.closest(selector);
      if (match instanceof HTMLElement) {
        return match;
      }
    } catch {
      // Ignore invalid selector.
    }
  }

  return null;
}

export function findFirstMatching(
  root: ParentNode,
  group: SelectorGroup,
  predicate?: (el: HTMLElement) => boolean,
): HTMLElement | null {
  for (const selector of allSelectors(group)) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = root.querySelectorAll(selector);
    } catch {
      continue;
    }

    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes.item(i);
      if (!(node instanceof HTMLElement)) {
        continue;
      }
      if (!predicate || predicate(node)) {
        return node;
      }
    }
  }

  return null;
}

/**
 * Collects unique matching HTMLElements from the first selector tier that
 * yields results (primary first, then fallbacks), pruning nested duplicates
 * and preserving document order.
 */
export function queryDistinctElements(
  root: ParentNode,
  group: SelectorGroup,
  filter?: (el: HTMLElement) => boolean,
): HTMLElement[] {
  const collectFromList = (selectors: readonly string[]): HTMLElement[] => {
    const seen = new Set<HTMLElement>();

    for (const selector of selectors) {
      let nodes: NodeListOf<Element>;
      try {
        nodes = root.querySelectorAll(selector);
      } catch {
        continue;
      }

      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes.item(i);
        if (!(node instanceof HTMLElement)) {
          continue;
        }
        if (filter && !filter(node)) {
          continue;
        }
        seen.add(node);
      }

      // Stop within this tier once a selector produces valid matches to avoid
      // mixing granular sub-nodes with outer container nodes.
      if (seen.size > 0) {
        break;
      }
    }

    const candidates = Array.from(seen);
    // Drop elements nested inside another matched element.
    const outermost = candidates.filter(
      (candidate) =>
        !candidates.some(
          (other) => other !== candidate && other.contains(candidate),
        ),
    );

    outermost.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
        return -1;
      }
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
        return 1;
      }
      return 0;
    });

    return outermost;
  };

  const primaryMatches = collectFromList(group.primary);
  if (primaryMatches.length > 0) {
    return primaryMatches;
  }

  return collectFromList(group.fallbacks);
}

/**
 * Resolves the active prompt input strictly through the active platform's
 * selector registry, prioritizing the event target and `document.activeElement`.
 */
export function findPlatformPromptInput(
  promptGroup: SelectorGroup,
  target?: EventTarget | null,
): HTMLElement | null {
  const tryCandidate = (node: EventTarget | null | undefined): HTMLElement | null => {
    if (!node) {
      return null;
    }

    const matched = closestMatchingElement(node, promptGroup);
    if (matched && isEditableInput(matched) && isElementVisible(matched)) {
      return matched;
    }

    if (
      node instanceof HTMLElement &&
      isEditableInput(node) &&
      isElementVisible(node) &&
      matchesAnySelector(node, allSelectors(promptGroup))
    ) {
      return node;
    }

    return null;
  };

  const fromTarget = tryCandidate(target);
  if (fromTarget) {
    return fromTarget;
  }

  const fromActive = tryCandidate(document.activeElement);
  if (fromActive) {
    return fromActive;
  }

  return findFirstMatching(
    document,
    promptGroup,
    (el) => isEditableInput(el) && isElementVisible(el),
  );
}

export function isAnyVisibleMatch(group: SelectorGroup): boolean {
  return (
    findFirstMatching(document, group, (el) => isElementVisible(el)) !== null
  );
}

export function isElementAfter(a: Node, b: Node): boolean {
  return Boolean(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
}

export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\u200B|\u200C|\u200D|\uFEFF/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function serializeDetachedNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  if (el.tagName === 'BR') {
    return '\n';
  }

  if (el.tagName === 'PRE') {
    const codeText = el.textContent ?? '';
    return `\n${codeText}\n`;
  }

  let output = '';
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes.item(i);
    if (child) {
      output += serializeDetachedNode(child);
    }
  }

  if (BLOCK_TAGS.has(el.tagName)) {
    return `\n${output}\n`;
  }

  return output;
}

/**
 * Clones an element, strips non-content UI chrome (copy buttons, toolbars,
 * collapsed thinking drawers, disclaimers), and returns normalized plain text
 * without forcing layout reflows.
 */
export function extractSanitizedText(
  element: HTMLElement,
  stripGroup?: SelectorGroup,
): string {
  const clone = element.cloneNode(true) as HTMLElement;

  if (stripGroup) {
    for (const selector of allSelectors(stripGroup)) {
      let removable: NodeListOf<Element>;
      try {
        removable = clone.querySelectorAll(selector);
      } catch {
        continue;
      }

      for (let i = 0; i < removable.length; i += 1) {
        const node = removable.item(i);
        node?.remove();
      }
    }
  }

  return normalizeExtractedText(serializeDetachedNode(clone));
}

export interface LatestMessagePair {
  readonly userElement: HTMLElement | null;
  readonly assistantElement: HTMLElement;
}

/**
 * Pairs the latest assistant message with its immediately preceding user message.
 * Returns `null` if no assistant message exists OR if a newer user message
 * appears after the latest assistant message (indicating the assistant reply
 * for the newest prompt has not rendered yet).
 */
export function findLatestMessagePair(
  userElements: readonly HTMLElement[],
  assistantElements: readonly HTMLElement[],
): LatestMessagePair | null {
  const latestAssistant = assistantElements[assistantElements.length - 1];
  if (!latestAssistant) {
    return null;
  }

  const latestUser = userElements[userElements.length - 1];
  if (latestUser && isElementAfter(latestUser, latestAssistant)) {
    return null;
  }

  let precedingUser: HTMLElement | null = null;
  for (let i = userElements.length - 1; i >= 0; i -= 1) {
    const candidate = userElements[i];
    if (!candidate) {
      continue;
    }
    if (isElementAfter(latestAssistant, candidate)) {
      precedingUser = candidate;
      break;
    }
  }

  return {
    userElement: precedingUser,
    assistantElement: latestAssistant,
  };
}