# Platform Selector Registry & Maintenance Guide

Ambient Context Engine isolates all host-site DOM logic behind the `PlatformAdapter` interface in `utils/platforms/`. Never add raw site-specific CSS selectors to `entrypoints/content.ts`.

## Architecture

| File | Responsibility |
| --- | --- |
| `utils/platforms/types.ts` | Shared `PlatformId`, `SelectorGroup`, `ConversationTurn`, and `PlatformAdapter` contracts |
| `utils/platforms/domHelpers.ts` | Visibility/editable checks, distinct DOM-order querying, clone-based sanitization, and user/assistant turn pairing |
| `utils/platforms/chatgpt.ts` | ChatGPT (`chatgpt.com`, `chat.openai.com`) adapter |
| `utils/platforms/claude.ts` | Claude (`claude.ai`) adapter |
| `utils/platforms/gemini.ts` | Gemini (`gemini.google.com`) adapter |
| `utils/platforms/index.ts` | `detectPlatformAdapter(url)` factory |

Each `SelectorGroup` separates **`primary`** selectors (most specific, stable test IDs/custom elements) from **`fallbacks`** (broader role/ARIA/structural selectors evaluated only if `primary` returns no matches).

---

## Selector Reference by Platform

### ChatGPT (`utils/platforms/chatgpt.ts`)
- **`promptInput`**:
  - Primary: `#prompt-textarea`, `div.ProseMirror[contenteditable="true"][id="prompt-textarea"]`
  - Fallbacks: `form [contenteditable="true"][role="textbox"]`, `form textarea[data-id="root"]`, `main form textarea`
- **`sendButton`**:
  - Primary: `button[data-testid="send-button"]`, `button[aria-label*="Send prompt" i]`
  - Fallbacks: `button[aria-label="Send" i]`, `form button[type="submit"]`
- **`stopButton` / `streamingIndicator`**:
  - Stop: `button[data-testid="stop-button"]`, `button[aria-label*="Stop streaming" i]`, `button[aria-label*="Stop generating" i]`
  - Streaming: `[data-message-author-role="assistant"] .result-streaming`, `[data-message-author-role="assistant"] [data-is-streaming="true"]`
- **`userMessage` / `assistantMessage`**:
  - `[data-message-author-role="user"]` / `[data-message-author-role="assistant"]` (body extracted from `.markdown`)
- **`stripFromAssistant`**: `button`, `[role="toolbar"]`, copy/feedback `data-testid` controls, reasoning/thought panels, `details`, `.sr-only`, `svg`
- **`observerRoot`**: `main`, `[role="main"]`, `#__next`
- **Excluded routes**: `/auth`, `/login`, `/signup`, `/pricing`, `/settings`, `/explore`, `/share`, `/account`, `/legal`, `/policies`, `/status`, `/apps`, `/library`, `/sora`

### Claude (`utils/platforms/claude.ts`)
- **`promptInput`**:
  - Primary: `div.ProseMirror[contenteditable="true"]`, `[data-testid="chat-input"] [contenteditable="true"]`, `[data-testid="chat-input"][contenteditable="true"]`
  - Fallbacks: `fieldset div[contenteditable="true"][role="textbox"]`, `fieldset textarea`
- **`sendButton`**:
  - Primary: `button[aria-label="Send Message" i]`, `button[aria-label="Send message" i]`, `button[data-testid="send-button"]`
  - Fallbacks: `fieldset button[type="submit"]`, `button[aria-label*="Send" i]`
- **`stopButton` / `streamingIndicator`**:
  - Stop: `button[aria-label="Stop Response" i]`, `button[aria-label="Stop response" i]`, `button[data-testid="stop-button"]`
  - Streaming: `[data-is-streaming="true"]`, `.is-streaming`
- **`userMessage` / `assistantMessage`**:
  - User: `[data-testid="user-message"]` (fallbacks: `[data-testid="human-turn"]`, `.font-user-message`)
  - Assistant: `[data-is-streaming]`, `.font-claude-response` (fallbacks: `.font-claude-message`, `[data-testid="assistant-message"]`); body extracted from `.standard-markdown` / `.progressive-markdown`
- **`stripFromAssistant`**: `[data-testid*="thinking"]`, `[class*="thinking"]`, `[data-testid*="action-bar"]`, `[data-testid="artifact-block-header"]`, `details`, `[role="toolbar"]`, `button`, `.sr-only`, `svg`
- **`observerRoot`**: `main`, `[role="main"]`, `#root`
- **Excluded routes**: `/login`, `/settings`, `/upgrade`, `/pricing`, `/recents`, `/chats`, `/projects` (index), `/artifacts`, `/billing`, `/legal`, `/onboarding`, `/share`

### Gemini (`utils/platforms/gemini.ts`)
- **`promptInput`**:
  - Primary: `rich-textarea .ql-editor[contenteditable="true"]`, `div.ql-editor[contenteditable="true"][role="textbox"]`, `rich-textarea [contenteditable="true"]`
  - Fallbacks: `[aria-label*="Enter a prompt" i][contenteditable="true"]`, `textarea[aria-label*="Enter a prompt" i]`
- **`sendButton`**:
  - Primary: `button.send-button`, `button[aria-label="Send message" i]`, `.send-button-container button`
  - Fallbacks: `button[aria-label*="Send" i]`
- **`stopButton` / `streamingIndicator`**:
  - Stop: `button.stop-button`, `button[aria-label*="Stop response" i]`, `button[aria-label*="Stop generating" i]`
  - Streaming: `model-response[aria-busy="true"]`, `.response-container[aria-busy="true"]`, `bard-avatar[aria-busy="true"]`, `mat-progress-bar`
- **`userMessage` / `assistantMessage`**:
  - User: `user-query`, `user-query-content` (fallbacks: `[data-test-id="user-query"]`, `.query-text`)
  - Assistant: `model-response` (fallbacks: `response-container`, `[data-test-id="model-response"]`); body extracted from `message-content` / `.markdown`
- **`stripFromAssistant`**: `model-thoughts`, `.thoughts-container`, `[data-test-id*="thought"]`, `mat-expansion-panel`, `message-actions`, `response-footer`, `.response-actions`, `sources-carousel`, `tts-control`, `[role="toolbar"]`, `button`, `mat-icon`, `svg`, `.cdk-visually-hidden`, `.disclaimer`
- **`observerRoot`**: `chat-window`, `main`, `[role="main"]`, `bard-sidenav-content`
- **Excluded routes**: `/settings`, `/extensions`, `/saved-info`, `/updates`, `/faq`, `/privacy`, `/share`, `/gems/view`, `/gems/create`, `/gems/edit` (account prefixes like `/u/1/` are stripped before matching)

---

## How to Update Selectors When a Site DOM Changes

1. **Reproduce in Dev Mode:** Run `npm run dev`, open DevTools on the affected site, and filter the console by `[ACE]`. Dev-only logs show active route keys, observer attachment, refinement status, and turn ingestion events without logging prompt/response text.
2. **Inspect the broken element** in the Elements panel:
   - Prefer semantic attributes (`data-testid`, `data-message-author-role`, `data-is-streaming`, custom element tags like `model-response` / `rich-textarea`, or stable `aria-label`s) over obfuscated utility classes.
3. **Update only the matching adapter file** (`utils/platforms/<site>.ts`):
   - Place the new selector at the top of `primary` and demote older selectors to `fallbacks` while the rollout is mixed.
   - If new UI chrome leaks into ingested memories (e.g., new thinking accordions or citation toolbars), add its selector to `stripFromAssistant.primary`.
4. **Verify:**
   - Run `npm run compile` and `npm run build`.
   - Test `Alt + Enter` refinement (multi-line prompt + error state with backend stopped), Enter-key submission, Send-button submission, SPA chat switching, and page reload deduplication.