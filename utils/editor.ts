function normalizeEditorValue(raw: string): string {
  return raw
    .replace(/\u200B|\uFEFF/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function setNativeInputValue(
  el: HTMLTextAreaElement | HTMLInputElement,
  value: string,
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;

  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

function dispatchInputEvents(el: HTMLElement, data: string): void {
  try {
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: false,
        inputType: 'insertReplacementText',
        data,
      }),
    );
  } catch {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function selectAllContent(el: HTMLElement): Selection | null {
  const selection = window.getSelection();
  if (!selection) {
    return null;
  }

  const range = document.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

function collapseCaretToEnd(el: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) {
    return;
  }

  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Replaces a contenteditable editor's DOM using paragraph nodes (`<p>`) so
 * ProseMirror, Quill, and Angular `rich-textarea` keep multi-line structure intact.
 */
function replaceContentEditableParagraphs(el: HTMLElement, text: string): void {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const fragment = document.createDocumentFragment();

  for (const line of lines) {
    const paragraph = document.createElement('p');
    if (line.length === 0) {
      paragraph.appendChild(document.createElement('br'));
    } else {
      paragraph.textContent = line;
    }
    fragment.appendChild(paragraph);
  }

  el.replaceChildren(fragment);
  collapseCaretToEnd(el);

  try {
    el.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertReplacementText',
        data: text,
      }),
    );
  } catch {
    // Some engines restrict synthetic InputEvent constructors.
  }

  dispatchInputEvents(el, text);
}

/**
 * Reads the current user prompt text from a textarea, input, or rich
 * contenteditable editor (ProseMirror, Quill, Angular rich-textarea).
 */
export function readPromptText(input: HTMLElement): string {
  if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
    return normalizeEditorValue(input.value);
  }

  const raw = input.innerText || input.textContent || '';
  return normalizeEditorValue(raw);
}

/**
 * Replaces prompt editor contents without triggering form submission so the
 * user can review and edit the refined prompt before sending.
 */
export function writePromptText(input: HTMLElement, nextText: string): boolean {
  if (!input.isConnected) {
    return false;
  }

  const normalizedTarget = nextText.replace(/\r\n?/g, '\n');

  if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
    input.focus();
    setNativeInputValue(input, normalizedTarget);
    const caret = normalizedTarget.length;
    input.setSelectionRange(caret, caret);
    dispatchInputEvents(input, normalizedTarget);
    return normalizeEditorValue(input.value) === normalizeEditorValue(normalizedTarget);
  }

  if (
    input.isContentEditable ||
    input.getAttribute('contenteditable') === 'true' ||
    input.getAttribute('contenteditable') === 'plaintext-only'
  ) {
    input.focus();
    selectAllContent(input);

    // Prefer native execCommand first so ProseMirror/Quill internal state
    // and undo history stay synchronized without breaking editor transactions.
    let updated = false;
    try {
      updated = document.execCommand('insertText', false, normalizedTarget);
    } catch {
      updated = false;
    }

    const expected = normalizeEditorValue(normalizedTarget);
    if (updated && readPromptText(input) === expected) {
      collapseCaretToEnd(input);
      dispatchInputEvents(input, normalizedTarget);
      return true;
    }

    // Fallback to structured <p> replacement + input event sync.
    replaceContentEditableParagraphs(input, normalizedTarget);
    return readPromptText(input) === expected;
  }

  return false;
}