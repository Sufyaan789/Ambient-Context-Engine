export type ToastVariant = 'loading' | 'success' | 'error';

const HOST_ID = 'ace-status-toast-host';

const TOAST_STYLES = `
:host {
  all: initial;
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483647;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}

.ace-toast {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 240px;
  max-width: 360px;
  padding: 11px 14px;
  border-radius: 12px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: rgba(255, 255, 255, 0.96);
  color: #0f172a;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.16);
  backdrop-filter: blur(10px);
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 160ms ease, transform 160ms ease;
}

.ace-toast.is-visible {
  opacity: 1;
  transform: translateY(0);
}

.ace-toast[data-variant="success"] {
  border-color: rgba(16, 185, 129, 0.35);
}

.ace-toast[data-variant="error"] {
  border-color: rgba(239, 68, 68, 0.4);
}

.ace-indicator {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ace-spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid rgba(59, 130, 246, 0.24);
  border-top-color: #2563eb;
  animation: ace-spin 0.75s linear infinite;
}

.ace-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.ace-toast[data-variant="success"] .ace-dot {
  background: #10b981;
}

.ace-toast[data-variant="error"] .ace-dot {
  background: #ef4444;
}

.ace-body {
  flex: 1 1 auto;
  min-width: 0;
}

.ace-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  margin: 0;
}

.ace-detail {
  font-size: 12px;
  line-height: 1.35;
  margin: 3px 0 0;
  color: #475569;
  word-break: break-word;
}

.ace-detail:empty {
  display: none;
}

.ace-close {
  flex: 0 0 auto;
  border: none;
  background: transparent;
  color: #64748b;
  font-size: 16px;
  line-height: 1;
  padding: 2px 4px;
  margin: -2px -4px 0 0;
  cursor: pointer;
  border-radius: 6px;
}

.ace-close:hover {
  color: #0f172a;
  background: rgba(15, 23, 42, 0.06);
}

@media (prefers-color-scheme: dark) {
  .ace-toast {
    border-color: rgba(148, 163, 184, 0.24);
    background: rgba(15, 23, 42, 0.94);
    color: #f8fafc;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  }

  .ace-detail {
    color: #cbd5e1;
  }

  .ace-close {
    color: #94a3b8;
  }

  .ace-close:hover {
    color: #f8fafc;
    background: rgba(248, 250, 252, 0.1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ace-toast {
    transition: none;
  }

  .ace-spinner {
    animation: none;
  }
}

@keyframes ace-spin {
  to {
    transform: rotate(360deg);
  }
}
`;

export class StatusToastController {
  private host: HTMLDivElement | null = null;
  private container: HTMLDivElement | null = null;
  private indicator: HTMLDivElement | null = null;
  private titleEl: HTMLParagraphElement | null = null;
  private detailEl: HTMLParagraphElement | null = null;
  private hideTimer: number | null = null;
  private destroyed = false;

  private ensureMounted(): boolean {
    if (this.destroyed) {
      return false;
    }

    if (this.host && this.host.isConnected && this.container) {
      return true;
    }

    const existing = document.getElementById(HOST_ID);
    existing?.remove();

    const host = document.createElement('div');
    host.id = HOST_ID;

    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = TOAST_STYLES;

    const container = document.createElement('div');
    container.className = 'ace-toast';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');

    const indicator = document.createElement('div');
    indicator.className = 'ace-indicator';

    const body = document.createElement('div');
    body.className = 'ace-body';

    const titleEl = document.createElement('p');
    titleEl.className = 'ace-title';

    const detailEl = document.createElement('p');
    detailEl.className = 'ace-detail';

    body.append(titleEl, detailEl);

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'ace-close';
    closeButton.setAttribute('aria-label', 'Dismiss status notification');
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => this.hide());

    container.append(indicator, body, closeButton);
    shadow.append(style, container);

    const mountPoint = document.documentElement ?? document.body;
    if (!mountPoint) {
      return false;
    }

    mountPoint.appendChild(host);
    this.host = host;
    this.container = container;
    this.indicator = indicator;
    this.titleEl = titleEl;
    this.detailEl = detailEl;
    return true;
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private show(
    variant: ToastVariant,
    title: string,
    detail: string,
    autoHideMs: number | null,
  ): void {
    if (!this.ensureMounted() || !this.container || !this.indicator || !this.titleEl || !this.detailEl) {
      return;
    }

    this.clearHideTimer();

    this.container.dataset.variant = variant;
    this.container.setAttribute('role', variant === 'error' ? 'alert' : 'status');
    this.container.setAttribute(
      'aria-live',
      variant === 'error' ? 'assertive' : 'polite',
    );

    const icon = document.createElement('span');
    icon.className = variant === 'loading' ? 'ace-spinner' : 'ace-dot';
    this.indicator.replaceChildren(icon);

    this.titleEl.textContent = title;
    this.detailEl.textContent = detail;

    // Trigger CSS transition on next frame.
    window.requestAnimationFrame(() => {
      if (!this.destroyed && this.container) {
        this.container.classList.add('is-visible');
      }
    });

    if (autoHideMs !== null && autoHideMs > 0) {
      this.hideTimer = window.setTimeout(() => {
        this.hide();
      }, autoHideMs);
    }
  }

  showLoading(title = 'Refining prompt...', detail = 'Keeping your original text intact'): void {
    this.show('loading', title, detail, null);
  }

  showSuccess(title: string, detail = '', autoHideMs = 3600): void {
    this.show('success', title, detail, autoHideMs);
  }

  showError(title: string, detail = '', autoHideMs = 6000): void {
    this.show('error', title, detail, autoHideMs);
  }

  hide(): void {
    this.clearHideTimer();
    if (this.container) {
      this.container.classList.remove('is-visible');
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.clearHideTimer();
    this.host?.remove();
    this.host = null;
    this.container = null;
    this.indicator = null;
    this.titleEl = null;
    this.detailEl = null;
  }
}