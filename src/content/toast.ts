import type { ErrorCode } from '../shared/errors.js';
import { getUiCopy, type ToastCopy } from '../shared/i18n.js';
import { createSvgIcon, type IconName } from '../shared/icons.js';
import type { BlockTransformError, NativeLang } from '../shared/types.js';

export const TOAST_HOST_ID = 'inlay-toast-host';

export interface ToastControllerOptions {
  doc?: Document;
  getNativeLang?: () => NativeLang;
  onRetry?: () => Promise<void> | void;
  onOpenSettings?: () => Promise<void> | void;
  onOpenAiSettings?: () => Promise<void> | void;
  onVerifyHuman?: () => Promise<void> | void;
}

export interface ToastInfoInput {
  title: string;
  detail: string;
  showSettings?: boolean;
}

export interface ToastController {
  showError(error: BlockTransformError): void;
  showInfo(dedupeKey: string, input: ToastInfoInput): void;
  hide(): void;
  resetSession(): void;
  isVisible(): boolean;
  destroy(): void;
}

const TOAST_CSS = `
:host {
  all: initial;
  --paper: #faf8f4;
  --surface: #f2efe8;
  --white: #ffffff;
  --ink: #16181d;
  --ink-soft: #3d4350;
  --muted: #636b7a;
  --cobalt: #2362d1;
  --cobalt-ink: #2362d1;
  --cobalt-deep: #1a4faf;
  --cobalt-pale: #eaf1ff;
  --ochre: #b56910;
  --ochre-ink: #8c4f08;
  --ochre-pale: #fef2e1;
  --line: rgba(22, 24, 29, 0.09);
  --line-strong: rgba(22, 24, 29, 0.16);
  position: fixed;
  z-index: 2147483647;
  right: 20px;
  bottom: 20px;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
  color-scheme: light dark;
}
.toast {
  pointer-events: auto;
  width: min(360px, calc(100vw - 32px));
  max-width: 360px;
  background: var(--white);
  color: var(--ink);
  border: 1px solid var(--line-strong);
  border-radius: 14px;
  box-shadow:
    0 14px 34px rgba(22, 24, 29, 0.14),
    0 2px 6px rgba(22, 24, 29, 0.06);
  padding: 13px 14px;
  box-sizing: border-box;
  font-size: 13.5px;
  line-height: 1.45;
}
.toast-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.toast-icon {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--ochre-pale);
  color: var(--ochre-ink);
  border: 1px solid rgba(181, 105, 16, 0.25);
}
.toast-icon-info {
  background: var(--cobalt-pale);
  color: var(--cobalt-ink);
  border-color: rgba(35, 98, 209, 0.25);
}
.toast-body {
  flex: 1;
  min-width: 0;
}
.toast-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.toast-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--ink);
}
.toast-detail {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--ink-soft);
}
.toast-safe {
  margin: 5px 0 0;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--muted);
}
.toast-actions {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
  background: var(--paper);
  color: var(--ink);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.btn:hover:not(:disabled) {
  background: var(--surface);
}
.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.btn-primary {
  background: var(--cobalt);
  border-color: var(--cobalt);
  color: #ffffff;
}
.btn-primary:hover:not(:disabled) {
  background: var(--cobalt-deep);
  border-color: var(--cobalt-deep);
}
.dismiss-btn {
  appearance: none;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.dismiss-btn:hover {
  background: var(--surface);
  color: var(--ink);
}
.btn:focus-visible,
.dismiss-btn:focus-visible {
  outline: 2px solid var(--cobalt);
  outline-offset: 2px;
}
@media (prefers-color-scheme: dark) {
  :host {
    --obsidian-raised: #1a1f2b;
    --surface: #222836;
    --paper: #222836;
    --ink: #f3f5f8;
    --ink-soft: #cbd2de;
    --muted: #9aa3b2;
    --cobalt: #3b82f6;
    --cobalt-ink: #82aef9;
    --cobalt-deep: #2563eb;
    --cobalt-pale: rgba(59, 130, 246, 0.18);
    --ochre: #ffc466;
    --ochre-ink: #ffc466;
    --ochre-pale: rgba(255, 196, 102, 0.14);
    --line: rgba(255, 255, 255, 0.1);
    --line-strong: rgba(255, 255, 255, 0.16);
  }
  .toast {
    background: var(--obsidian-raised);
    color: var(--ink);
    border-color: var(--line-strong);
    box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.28);
  }
  .toast-icon {
    border-color: rgba(255, 196, 102, 0.32);
  }
  .toast-icon-info {
    border-color: rgba(59, 130, 246, 0.35);
  }
  .dismiss-btn:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
  }
}
@media (prefers-reduced-motion: reduce) {
  .btn,
  .dismiss-btn {
    transition: none;
  }
}
`;

function shouldShowSettingsAction(code: ErrorCode): boolean {
  return (
    code === 'unauthenticated' ||
    code === 'forbidden' ||
    code === 'rate_limited' ||
    code === 'unavailable' ||
    code === 'invalid_request' ||
    code === 'not_found'
  );
}

function getToastDedupeKey(error: BlockTransformError): string {
  if (error.action) {
    return `${error.code}:${error.action}`;
  }
  if (error.code === 'rate_limited') {
    return typeof error.retryAfterMs === 'number' && error.retryAfterMs > 60_000
      ? 'rate_limited:daily'
      : 'rate_limited:burst';
  }
  return error.code;
}

/**
 * Creates an isolated Shadow DOM floating status toast (`#inlay-toast-host`)
 * that surfaces actionable, localized error guidance without leaking internal details.
 */
export function createToastController(options: ToastControllerOptions = {}): ToastController {
  const doc = options.doc ?? document;
  const shownKeys = new Set<string>();

  let hostEl: HTMLDivElement | null = null;
  let shadowRoot: ShadowRoot | null = null;
  let cardEl: HTMLDivElement | null = null;
  let visible = false;
  let retrying = false;

  function getCopy(): ToastCopy {
    return getUiCopy(options.getNativeLang?.() ?? 'en').toast;
  }

  function ensureMounted(): HTMLDivElement {
    if (hostEl && hostEl.isConnected && shadowRoot && cardEl) {
      return cardEl;
    }

    const existing = doc.getElementById(TOAST_HOST_ID);
    if (existing) {
      existing.remove();
    }

    hostEl = doc.createElement('div');
    hostEl.id = TOAST_HOST_ID;
    shadowRoot = hostEl.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = TOAST_CSS;
    shadowRoot.appendChild(style);

    cardEl = doc.createElement('div');
    cardEl.className = 'toast';
    cardEl.setAttribute('role', 'status');
    cardEl.setAttribute('aria-live', 'polite');
    cardEl.hidden = true;

    shadowRoot.appendChild(cardEl);
    (doc.body ?? doc.documentElement).appendChild(hostEl);
    return cardEl;
  }

  function hide(): void {
    visible = false;
    retrying = false;
    if (cardEl) {
      cardEl.hidden = true;
    }
  }

  function resetSession(): void {
    shownKeys.clear();
  }

  function renderToastCard(params: {
    variant: 'error' | 'info';
    title: string;
    detail: string;
    showRetry: boolean;
    showSettings: boolean;
    settingsLabel?: string;
    onSettingsClick?: () => Promise<void> | void;
    primaryAction?: {
      className: string;
      icon: IconName;
      label: string;
      onClick: () => Promise<void> | void;
    };
  }): void {
    const copy = getCopy();
    const card = ensureMounted();
    card.setAttribute('aria-label', copy.toastAriaLabel);
    card.replaceChildren();

    const row = doc.createElement('div');
    row.className = 'toast-row';

    const iconWrap = doc.createElement('div');
    iconWrap.className = params.variant === 'info' ? 'toast-icon toast-icon-info' : 'toast-icon';
    iconWrap.appendChild(createSvgIcon(params.variant === 'info' ? 'sparkles' : 'alert', 16, doc));
    row.appendChild(iconWrap);

    const body = doc.createElement('div');
    body.className = 'toast-body';

    const head = doc.createElement('div');
    head.className = 'toast-head';

    const titleEl = doc.createElement('p');
    titleEl.className = 'toast-title';
    titleEl.textContent = params.title;
    head.appendChild(titleEl);

    const dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'dismiss-btn';
    dismissBtn.setAttribute('aria-label', copy.dismissAria);
    dismissBtn.title = copy.dismissAria;
    dismissBtn.appendChild(createSvgIcon('x', 14, doc));
    dismissBtn.addEventListener('click', () => {
      hide();
    });
    head.appendChild(dismissBtn);

    body.appendChild(head);

    const detailEl = doc.createElement('p');
    detailEl.className = 'toast-detail';
    detailEl.textContent = params.detail;
    body.appendChild(detailEl);

    const safeEl = doc.createElement('p');
    safeEl.className = 'toast-safe';
    safeEl.textContent = copy.dataSafeNote;
    body.appendChild(safeEl);

    if (params.primaryAction || params.showRetry || params.showSettings) {
      const actions = doc.createElement('div');
      actions.className = 'toast-actions';

      if (params.primaryAction) {
        const actionSpec = params.primaryAction;
        const primaryBtn = doc.createElement('button');
        primaryBtn.type = 'button';
        primaryBtn.className = `btn btn-primary ${actionSpec.className}`;
        primaryBtn.appendChild(createSvgIcon(actionSpec.icon, 13, doc));
        const actionLabel = doc.createElement('span');
        actionLabel.textContent = actionSpec.label;
        primaryBtn.appendChild(actionLabel);
        primaryBtn.addEventListener('click', () => {
          void Promise.resolve(actionSpec.onClick()).catch(() => {});
        });
        actions.appendChild(primaryBtn);
      }

      if (params.showRetry) {
        const retryBtn = doc.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-retry';
        retryBtn.appendChild(createSvgIcon('refresh', 13, doc));
        const retryLabel = doc.createElement('span');
        retryLabel.textContent = copy.retry;
        retryBtn.appendChild(retryLabel);
        retryBtn.addEventListener('click', () => {
          if (retrying || !options.onRetry) return;
          retrying = true;
          retryBtn.disabled = true;
          retryLabel.textContent = copy.retrying;
          Promise.resolve(options.onRetry())
            .catch(() => {
              // Retry failure will surface a fresh error toast if applicable.
            })
            .finally(() => {
              retrying = false;
              if (retryBtn.isConnected) {
                retryBtn.disabled = false;
                retryLabel.textContent = copy.retry;
              }
            });
        });
        actions.appendChild(retryBtn);
      }

      if (params.showSettings) {
        const settingsBtn = doc.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.className = params.primaryAction
          ? 'btn btn-settings'
          : 'btn btn-primary btn-settings';
        settingsBtn.appendChild(createSvgIcon('settings', 13, doc));
        const settingsLabel = doc.createElement('span');
        settingsLabel.textContent = params.settingsLabel ?? copy.openSettings;
        settingsBtn.appendChild(settingsLabel);
        settingsBtn.addEventListener('click', () => {
          const handler = params.onSettingsClick ?? options.onOpenSettings;
          if (!handler) return;
          void Promise.resolve(handler()).catch(() => {});
        });
        actions.appendChild(settingsBtn);
      }

      body.appendChild(actions);
    }

    row.appendChild(body);
    card.appendChild(row);
    card.hidden = false;
    visible = true;
  }

  function showError(error: BlockTransformError): void {
    const dedupeKey = `error:${getToastDedupeKey(error)}`;
    if (shownKeys.has(dedupeKey)) {
      return;
    }
    shownKeys.add(dedupeKey);

    const copy = getCopy();
    if (error.action === 'verify_human') {
      renderToastCard({
        variant: 'error',
        title: copy.verifyHumanTitle,
        detail: copy.verifyHumanDetail,
        showRetry: false,
        showSettings: Boolean(options.onOpenSettings),
        ...(options.onOpenAiSettings ? { onSettingsClick: options.onOpenAiSettings } : {}),
        ...(options.onVerifyHuman
          ? {
              primaryAction: {
                className: 'btn-verify',
                icon: 'sparkles',
                label: copy.verifyHumanBtn,
                onClick: options.onVerifyHuman,
              },
            }
          : {}),
      });
      return;
    }
    if (error.action === 'upgrade_pro') {
      const openAi = options.onOpenAiSettings ?? options.onOpenSettings;
      renderToastCard({
        variant: 'error',
        title: copy.upgradeProTitle,
        detail: copy.upgradeProDetail,
        showRetry: false,
        showSettings: Boolean(openAi),
        settingsLabel: copy.upgradeProBtn,
        ...(openAi ? { onSettingsClick: openAi } : {}),
      });
      return;
    }

    const guidance = copy.byCode[error.code] ?? copy.byCode.unavailable;
    let detail: string;
    if (
      error.code === 'rate_limited' &&
      typeof error.retryAfterMs === 'number' &&
      error.retryAfterMs > 60_000
    ) {
      detail = copy.dailyLimitDetail;
    } else {
      const waitSuffix =
        error.code === 'rate_limited' &&
        typeof error.retryAfterMs === 'number' &&
        error.retryAfterMs > 0
          ? ` ${copy.waitHint(Math.max(1, Math.ceil(error.retryAfterMs / 1000)))}`
          : '';
      detail = `${guidance.detail}${waitSuffix}`;
    }

    renderToastCard({
      variant: 'error',
      title: guidance.title,
      detail,
      showRetry: error.retryable && Boolean(options.onRetry),
      showSettings: shouldShowSettingsAction(error.code) && Boolean(options.onOpenSettings),
    });
  }

  function showInfo(dedupeKey: string, input: ToastInfoInput): void {
    const namespacedKey = `info:${dedupeKey}`;
    if (shownKeys.has(namespacedKey)) {
      return;
    }
    shownKeys.add(namespacedKey);

    renderToastCard({
      variant: 'info',
      title: input.title,
      detail: input.detail,
      showRetry: false,
      showSettings: Boolean(input.showSettings && options.onOpenSettings),
    });
  }

  function destroy(): void {
    hide();
    resetSession();
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
      shadowRoot = null;
      cardEl = null;
    }
  }

  return {
    showError,
    showInfo,
    hide,
    resetSession,
    isVisible: () => visible,
    destroy,
  };
}
