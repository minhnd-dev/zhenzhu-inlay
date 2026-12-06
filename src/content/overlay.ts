import {
  createInitialFsrsCard,
  getRatingPreviews,
} from '../core/fsrs.js';
import { InlayError } from '../shared/errors.js';
import { getUiCopy, type OverlayCopy } from '../shared/i18n.js';
import { createSvgIcon } from '../shared/icons.js';
import type {
  AnkiRating,
  NativeLang,
  SerializedFsrsCard,
  SourceLang,
  TargetLang,
  TranslatedToken,
} from '../shared/types.js';
import type { OverlayTargetPayload } from './dom-engine.js';

export const OVERLAY_HOST_ID = 'inlay-overlay-host';
const DEFAULT_ENTER_DELAY_MS = 120;
const DEFAULT_HIDE_DELAY_MS = 180;

export interface OverlayMarkKnownInput {
  lemma: string;
  targetLang: TargetLang;
  surface?: string;
}

export interface OverlaySaveSentenceInput {
  lemma: string;
  targetLang: TargetLang;
  reading: string;
  gloss: string;
  sourceSentence: string;
  targetSentence: string;
  pageHost: string;
}

export interface OverlayRateDueWordInput {
  lemma: string;
  targetLang: TargetLang;
  rating: AnkiRating;
  reading?: string;
  gloss?: string;
}

export interface OverlayControllerOptions {
  doc?: Document;
  getTargetLang: () => TargetLang;
  getNativeLang?: () => NativeLang;
  getPageHost?: () => string;
  enterDelayMs?: number;
  hideDelayMs?: number;
  speechSynthesis?: Pick<SpeechSynthesis, 'cancel' | 'speak'>;
  onMarkKnown: (input: OverlayMarkKnownInput) => Promise<void> | void;
  onSaveSentence: (input: OverlaySaveSentenceInput) => Promise<{ syncStatus?: string } | void> | void;
  onRateDueWord: (
    input: OverlayRateDueWordInput,
  ) => Promise<{ updatedCard?: SerializedFsrsCard } | void> | void;
  onToggleOriginal?: (
    element: HTMLElement,
  ) => OverlayTargetPayload | null | undefined | void | Promise<OverlayTargetPayload | null | undefined | void>;
}

export interface OverlayController {
  show(payload: OverlayTargetPayload, anchorEl: HTMLElement): void;
  scheduleShow(payload: OverlayTargetPayload, anchorEl: HTMLElement): void;
  scheduleHide(): void;
  hideImmediate(): void;
  isVisible(): boolean;
  destroy(): void;
}

const OVERLAY_CSS = `
:host {
  all: initial;
  --paper: #faf8f4;
  --surface: #f2efe8;
  --white: #ffffff;
  --ink: #16181d;
  --ink-soft: #3d4350;
  --muted: #636b7a;
  --cobalt: #2362d1;
  --cobalt-deep: #1a4faf;
  --cobalt-pale: #eaf1ff;
  --ochre: #b56910;
  --ochre-ink: #8c4f08;
  --ochre-pale: #fef2e1;
  --line: rgba(22, 24, 29, 0.09);
  --line-strong: rgba(22, 24, 29, 0.15);
  position: fixed;
  z-index: 2147483647;
  top: 0;
  left: 0;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
  color-scheme: light dark;
}
.card {
  pointer-events: auto;
  position: fixed;
  min-width: min(296px, calc(100vw - 16px));
  max-width: min(356px, calc(100vw - 16px));
  width: min(336px, calc(100vw - 16px));
  background: var(--white);
  color: var(--ink);
  border: 1px solid var(--line-strong);
  border-radius: 14px;
  box-shadow:
    0 14px 34px rgba(22, 24, 29, 0.12),
    0 2px 6px rgba(22, 24, 29, 0.05);
  font-size: 14px;
  line-height: 1.45;
  box-sizing: border-box;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.card-mini {
  min-width: 0;
  width: auto;
  max-width: min(340px, calc(100vw - 16px));
}
.mini-pill-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
}
.mini-pill-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}
.tier-word {
  padding: 14px 14px 12px;
}
.tier-sentence {
  padding: 10px 14px 12px;
  background: var(--paper);
  border-top: 1px solid var(--line);
}
.tier-sentence-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: nowrap;
  margin-bottom: 5px;
}
.tier-sentence-labels {
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}
.tier-sentence-controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.term-wrap {
  min-width: 0;
  flex: 1;
}
.term-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 7px;
}
.term {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.25;
  color: var(--ink);
}
.reading {
  font-size: 13px;
  color: var(--muted);
  font-weight: 500;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.gloss {
  margin-top: 4px;
  color: var(--ink-soft);
  font-size: 14px;
  line-height: 1.42;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
}
.badge-known {
  background: var(--surface);
  color: var(--muted);
  border: 1px solid var(--line);
}
.badge-due {
  background: var(--ochre-pale);
  color: var(--ochre-ink);
  border: 1px solid rgba(181, 105, 16, 0.28);
}
.icon-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background: transparent;
  color: var(--muted);
  border: 1px solid transparent;
  border-radius: 8px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
}
.icon-btn:hover {
  background: var(--surface);
  color: var(--ink);
}
.icon-btn.is-saved {
  color: var(--cobalt);
  background: var(--cobalt-pale);
}
.icon-btn-sm {
  width: 26px;
  height: 26px;
  border-radius: 7px;
}
.icon-btn-text {
  width: auto;
  height: 26px;
  padding: 0 8px;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-soft);
  border-color: var(--line);
  background: var(--white);
}
.icon-btn-text:hover {
  background: var(--cobalt-pale);
  border-color: rgba(35, 98, 209, 0.35);
  color: var(--cobalt-deep);
}
.icon-btn:focus-visible,
.action-btn:focus-visible,
.fsrs-btn:focus-visible {
  outline: 2px solid var(--cobalt);
  outline-offset: 2px;
}
.source-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  letter-spacing: 0.01em;
}
.source-sep {
  color: var(--muted);
  opacity: 0.65;
}
.source-text {
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.48;
}
.action-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--white);
  color: var(--ink);
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  padding: 5px 10px;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.action-btn-primary {
  background: var(--cobalt);
  color: #ffffff;
  border-color: var(--cobalt);
}
.action-btn-primary:hover {
  background: var(--cobalt-deep);
  border-color: var(--cobalt-deep);
  color: #ffffff;
}
.fsrs-row {
  margin-top: 12px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  overflow: hidden;
}
.fsrs-btn {
  appearance: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 6px 4px;
  border: none;
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.fsrs-btn[data-rating="again"]:hover,
.fsrs-btn[data-rating="hard"]:hover {
  background: var(--ochre-pale);
  color: var(--ochre-ink);
}
.fsrs-btn[data-rating="good"]:hover,
.fsrs-btn[data-rating="easy"]:hover,
.fsrs-btn.is-confirmed {
  background: var(--cobalt-pale);
  color: var(--cobalt-deep);
}
.fsrs-interval {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.fsrs-btn:hover .fsrs-interval,
.fsrs-btn.is-confirmed .fsrs-interval {
  color: inherit;
  opacity: 0.85;
}
.status-msg {
  padding: 6px 14px 8px;
  font-size: 12px;
  color: var(--cobalt-deep);
  font-weight: 500;
  background: var(--paper);
  border-top: 1px solid var(--line);
}
.status-warn {
  color: var(--ochre-ink);
}
@media (prefers-color-scheme: dark) {
  :host {
    --obsidian-raised: #1a1f2b;
    --obsidian-footer: #141822;
    --surface: #222836;
    --ink: #f3f5f8;
    --ink-soft: #cbd2de;
    --muted: #9aa3b2;
    --cobalt: #3b82f6;
    --cobalt-deep: #2563eb;
    --cobalt-pale: rgba(59, 130, 246, 0.18);
    --ochre: #ffc466;
    --ochre-ink: #ffc466;
    --ochre-pale: rgba(255, 196, 102, 0.14);
    --line: rgba(255, 255, 255, 0.10);
    --line-strong: rgba(255, 255, 255, 0.16);
  }
  .card {
    background: var(--obsidian-raised);
    color: var(--ink);
    border-color: var(--line-strong);
    box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.28);
  }
  .tier-sentence {
    background: var(--obsidian-footer);
  }
  .icon-btn:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
  }
  .icon-btn.is-saved {
    color: #60a5fa;
    background: rgba(59, 130, 246, 0.18);
  }
  .icon-btn-text {
    background: var(--obsidian-raised);
    color: var(--ink-soft);
    border-color: var(--line-strong);
  }
  .icon-btn-text:hover {
    background: var(--cobalt-pale);
    border-color: rgba(96, 165, 250, 0.45);
    color: #93c5fd;
  }
  .badge-known {
    background: rgba(255, 255, 255, 0.06);
    color: var(--muted);
  }
  .badge-due {
    border-color: rgba(255, 196, 102, 0.34);
  }
  .fsrs-btn {
    background: rgba(255, 255, 255, 0.04);
    color: var(--ink);
  }
  .fsrs-btn[data-rating="again"]:hover,
  .fsrs-btn[data-rating="hard"]:hover {
    background: var(--ochre-pale);
    color: var(--ochre-ink);
  }
  .fsrs-btn[data-rating="good"]:hover,
  .fsrs-btn[data-rating="easy"]:hover,
  .fsrs-btn.is-confirmed {
    background: var(--cobalt-pale);
    color: #93c5fd;
  }
  .status-msg {
    background: var(--obsidian-footer);
    color: #93c5fd;
  }
  .status-warn {
    color: var(--ochre-ink);
  }
}
@media (prefers-reduced-motion: reduce) {
  .icon-btn,
  .action-btn,
  .fsrs-btn {
    transition: none;
  }
}
`;

function mapSpeechLang(lang: SourceLang | TargetLang): string {
  switch (lang) {
    case 'zh':
      return 'zh-CN';
    case 'ja':
      return 'ja-JP';
    case 'ko':
      return 'ko-KR';
    case 'es':
      return 'es-ES';
    case 'en':
      return 'en-US';
  }
}

/**
 * The failed action plus what to do about it, chosen by error code (never by message text). An
 * error that is not an InlayError came from the overlay's own code, so it gets the generic hint.
 */
function describeActionError(copy: OverlayCopy, action: string, err: unknown): string {
  const code = err instanceof InlayError ? err.code : 'internal';
  return `${action} ${copy.actionErrorHints[code]}`;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object' || !('nodeType' in target)) {
    return false;
  }
  const node = target as Node;
  if (node.nodeType !== 1) {
    return false;
  }
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return Boolean(el.isContentEditable) || el.matches('[contenteditable]:not([contenteditable="false"])');
}

function getEnclosingSentenceText(anchorEl: HTMLElement): string {
  const block =
    anchorEl.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th') ??
    anchorEl.parentElement ??
    anchorEl;
  const clone = block.cloneNode(true) as Element;
  for (const injected of clone.querySelectorAll('rt, rp, .inlay-mini-gloss')) {
    injected.remove();
  }
  const raw = (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
  return raw.slice(0, 900);
}

/**
 * Creates a Shadow DOM floating overlay controller (`#inlay-overlay-host`) supporting
 * unified Word/Phrase and Sentence `i+1` cards, unified 4-step FSRS review bar,
 * TTS audio, 2-way original toggle, and keyboard shortcuts.
 */
export function createOverlayController(options: OverlayControllerOptions): OverlayController {
  const doc = options.doc ?? document;
  const enterDelayMs = options.enterDelayMs ?? DEFAULT_ENTER_DELAY_MS;
  const hideDelayMs = options.hideDelayMs ?? DEFAULT_HIDE_DELAY_MS;

  let hostEl: HTMLDivElement | null = null;
  let shadowRoot: ShadowRoot | null = null;
  let cardEl: HTMLDivElement | null = null;
  let statusEl: HTMLDivElement | null = null;
  let activeTermRowEl: HTMLDivElement | null = null;
  let activeStatusBadgeEl: HTMLSpanElement | null = null;
  let activeSaveBtn: HTMLButtonElement | null = null;
  let enterTimer: ReturnType<typeof setTimeout> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let activePayload: OverlayTargetPayload | null = null;
  let activeAnchor: HTMLElement | null = null;
  let visible = false;

  function getCopy(): OverlayCopy {
    return getUiCopy(options.getNativeLang?.() ?? 'en').overlay;
  }

  function clearEnterTimer(): void {
    if (enterTimer !== null) {
      clearTimeout(enterTimer);
      enterTimer = null;
    }
  }

  function clearHideTimer(): void {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function ensureMounted(): { shadow: ShadowRoot; card: HTMLDivElement } {
    if (hostEl && hostEl.isConnected && shadowRoot && cardEl) {
      return { shadow: shadowRoot, card: cardEl };
    }

    const existing = doc.getElementById(OVERLAY_HOST_ID);
    if (existing) {
      existing.remove();
    }

    hostEl = doc.createElement('div');
    hostEl.id = OVERLAY_HOST_ID;
    shadowRoot = hostEl.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = OVERLAY_CSS;
    shadowRoot.appendChild(style);

    cardEl = doc.createElement('div');
    cardEl.className = 'card';
    cardEl.setAttribute('role', 'dialog');
    cardEl.setAttribute('aria-label', getCopy().cardAriaLabel);
    cardEl.hidden = true;

    cardEl.addEventListener('mouseenter', () => {
      clearHideTimer();
    });
    cardEl.addEventListener('mouseleave', () => {
      scheduleHide();
    });

    shadowRoot.appendChild(cardEl);
    (doc.body ?? doc.documentElement).appendChild(hostEl);
    return { shadow: shadowRoot, card: cardEl };
  }

  function setStatus(message: string, warn: boolean = false): void {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.className = warn ? 'status-msg status-warn' : 'status-msg';
    statusEl.hidden = message.length === 0;
  }

  function createKnownPill(): HTMLSpanElement {
    const badge = doc.createElement('span');
    badge.className = 'badge badge-known';
    badge.appendChild(createSvgIcon('check', 11, doc));
    const txt = doc.createElement('span');
    txt.textContent = getCopy().known;
    badge.appendChild(txt);
    return badge;
  }

  function showKnownPillLive(): void {
    if (!activeTermRowEl) return;
    if (activeStatusBadgeEl) {
      activeStatusBadgeEl.replaceWith(createKnownPill());
      activeStatusBadgeEl = activeTermRowEl.querySelector('.badge-known');
      return;
    }
    const pill = createKnownPill();
    activeStatusBadgeEl = pill;
    activeTermRowEl.appendChild(pill);
  }

  function speakText(text: string): void {
    const copy = getCopy();
    const synth =
      options.speechSynthesis ??
      (typeof window !== 'undefined' && 'speechSynthesis' in window
        ? window.speechSynthesis
        : undefined);
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      setStatus(copy.speechUnavailable, true);
      return;
    }
    try {
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = mapSpeechLang(options.getTargetLang());
      synth.speak(utterance);
      setStatus(copy.playingPronunciation);
    } catch {
      setStatus(copy.speechError, true);
    }
  }

  function positionCard(card: HTMLDivElement, anchorEl: HTMLElement): void {
    const rect = anchorEl.getBoundingClientRect();
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 768;

    const measuredRect = card.getBoundingClientRect();
    const cardW = measuredRect.width > 0 ? measuredRect.width : Math.min(344, winW - 16);
    const cardH = measuredRect.height > 0 ? measuredRect.height : 220;

    let left = rect.left;
    if (left + cardW > winW - 8) {
      left = Math.max(8, winW - cardW - 8);
    }
    if (left < 8) {
      left = 8;
    }

    const spaceBelow = winH - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    let top = rect.bottom + 8;
    if (spaceBelow < cardH && spaceAbove > spaceBelow) {
      top = Math.max(8, rect.top - cardH - 8);
    } else if (top + cardH > winH - 8) {
      top = Math.max(8, winH - cardH - 8);
    }

    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function appendFsrsButtons(
    container: HTMLElement,
    lemma: string,
    reading: string,
    gloss: string,
    fsrsCard?: SerializedFsrsCard,
  ): void {
    const copy = getCopy();
    const card = fsrsCard ?? createInitialFsrsCard();
    const previews = getRatingPreviews(card);
    const row = doc.createElement('div');
    row.className = 'fsrs-row';
    row.setAttribute('aria-label', copy.fsrsAriaLabel);

    const ratings: { rating: AnkiRating; label: string; title: string }[] = [
      { rating: 'again', label: copy.ratings.again, title: copy.ratingTitles.again },
      { rating: 'hard', label: copy.ratings.hard, title: copy.ratingTitles.hard },
      { rating: 'good', label: copy.ratings.good, title: copy.ratingTitles.good },
      { rating: 'easy', label: copy.ratings.easy, title: copy.ratingTitles.easy },
    ];

    for (const item of ratings) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'fsrs-btn';
      btn.dataset.rating = item.rating;
      btn.title = item.title;

      const titleSpan = doc.createElement('span');
      titleSpan.textContent = item.label;
      const intervalSpan = doc.createElement('span');
      intervalSpan.className = 'fsrs-interval';
      intervalSpan.textContent = previews[item.rating].intervalLabel;

      btn.appendChild(titleSpan);
      btn.appendChild(intervalSpan);

      btn.addEventListener('click', () => {
        void handleRateDueWord(lemma, item.rating, reading, gloss, row);
      });
      row.appendChild(btn);
    }

    container.appendChild(row);
  }

  async function handleMarkKnown(lemma: string, surface?: string): Promise<void> {
    const copy = getCopy();
    try {
      await options.onMarkKnown({
        lemma,
        targetLang: options.getTargetLang(),
        ...(surface ? { surface } : {}),
      });
      showKnownPillLive();
      setStatus(copy.markedKnown(lemma));
    } catch (err) {
      setStatus(describeActionError(copy, copy.markKnownError, err), true);
    }
  }

  async function handleSaveSentence(input: {
    lemma: string;
    reading: string;
    gloss: string;
    sourceSentence: string;
    targetSentence: string;
  }): Promise<void> {
    const copy = getCopy();
    const pageHost =
      options.getPageHost?.() ??
      (typeof window !== 'undefined' ? window.location.hostname : '');
    try {
      const res = await options.onSaveSentence({
        lemma: input.lemma,
        targetLang: options.getTargetLang(),
        reading: input.reading,
        gloss: input.gloss,
        sourceSentence: input.sourceSentence,
        targetSentence: input.targetSentence,
        pageHost,
      });
      if (activeSaveBtn) {
        activeSaveBtn.classList.add('is-saved');
        activeSaveBtn.replaceChildren(createSvgIcon('bookmarkFilled', 15, doc));
        activeSaveBtn.setAttribute('aria-pressed', 'true');
        activeSaveBtn.setAttribute('aria-label', copy.saved);
        activeSaveBtn.title = copy.saved;
      }
      if (res && res.syncStatus === 'queued') {
        setStatus(copy.savedQueued);
      } else {
        setStatus(copy.savedDone);
      }
    } catch (err) {
      setStatus(describeActionError(copy, copy.saveError, err), true);
    }
  }

  async function handleRateDueWord(
    lemma: string,
    rating: AnkiRating,
    reading?: string,
    gloss?: string,
    rowEl?: HTMLElement | null,
  ): Promise<void> {
    const copy = getCopy();
    try {
      await options.onRateDueWord({
        lemma,
        targetLang: options.getTargetLang(),
        rating,
        ...(reading ? { reading } : {}),
        ...(gloss ? { gloss } : {}),
      });
      const container = rowEl ?? cardEl?.querySelector('.fsrs-row');
      if (container) {
        for (const btn of container.querySelectorAll('.fsrs-btn')) {
          btn.classList.toggle('is-confirmed', (btn as HTMLElement).dataset.rating === rating);
        }
      }
      if (rating === 'easy') {
        showKnownPillLive();
        setStatus(copy.markedKnown(lemma));
      } else {
        setStatus(copy.reviewRecorded(rating));
      }
    } catch (err) {
      setStatus(describeActionError(copy, copy.rateError, err), true);
    }
  }

  function getSentenceTargets(
    payload: Extract<OverlayTargetPayload, { kind: 'sentence_i1' }>,
  ): TranslatedToken[] {
    const targets = payload.transform.tokens.filter((t) => t.isLearningTarget || t.isDue);
    if (payload.focusedToken) {
      const rest = targets.filter((t) => t.lemma !== payload.focusedToken?.lemma);
      return [payload.focusedToken, ...rest];
    }
    return targets;
  }

  function resolveActiveWord(payload: OverlayTargetPayload): {
    surface: string;
    lemma: string;
    reading: string;
    gloss: string;
    isDue: boolean;
    isKnown: boolean;
    fsrsCard?: SerializedFsrsCard;
    sourceSentence: string;
    targetSentence: string;
    originalDisplay: string;
    isSimplified: boolean;
    hasSentenceAudio: boolean;
  } {
    if (payload.kind === 'word_phrase') {
      const rep = payload.replacement;
      const isDue = Boolean(rep.isDue);
      return {
        surface: rep.replacementText,
        lemma: rep.lemma,
        reading: rep.reading,
        gloss: rep.gloss,
        isDue,
        isKnown: false,
        ...(rep.fsrsCard ? { fsrsCard: rep.fsrsCard } : {}),
        sourceSentence: getEnclosingSentenceText(payload.element) || rep.matchedText,
        targetSentence: rep.replacementText,
        originalDisplay: rep.matchedText,
        isSimplified: false,
        hasSentenceAudio: Boolean(rep.tokens && rep.tokens.length > 0),
      };
    }

    const { transform } = payload;
    const token =
      payload.focusedToken ?? getSentenceTargets(payload)[0] ?? transform.tokens[0];
    if (!token) {
      return {
        surface: getCopy().sentenceFallback,
        lemma: '',
        reading: '',
        gloss: '',
        isDue: false,
        isKnown: false,
        sourceSentence: transform.sourceSentence,
        targetSentence: transform.targetSentence,
        originalDisplay: transform.sourceSentence,
        isSimplified: transform.style === 'simplify',
        hasSentenceAudio: true,
      };
    }

    return {
      surface: token.surface,
      lemma: token.lemma,
      reading: token.reading,
      gloss: token.gloss,
      isDue: Boolean(token.isDue),
      isKnown: Boolean(token.isKnown),
      ...(token.fsrsCard ? { fsrsCard: token.fsrsCard } : {}),
      sourceSentence: transform.sourceSentence,
      targetSentence: transform.targetSentence,
      originalDisplay: transform.sourceSentence,
      isSimplified: transform.style === 'simplify',
      hasSentenceAudio: true,
    };
  }

  function applyToggleResult(
    current: OverlayTargetPayload,
    nextPayload: OverlayTargetPayload | null | undefined | void,
  ): void {
    if (nextPayload) {
      show(nextPayload, nextPayload.element);
      return;
    }
    if (!current.element.isConnected) {
      hideImmediate();
      return;
    }
    show({ ...current, isReverted: !current.isReverted }, current.element);
  }

  function handleToggleOriginal(): void {
    if (!activePayload) return;
    const current = activePayload;
    if (!options.onToggleOriginal) {
      show({ ...current, isReverted: !current.isReverted }, current.element);
      return;
    }
    try {
      const result = options.onToggleOriginal(current.element);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void (result as Promise<OverlayTargetPayload | null | undefined | void>).then(
          (resolved) => applyToggleResult(current, resolved),
          () => setStatus(getCopy().toggleOriginalError, true),
        );
        return;
      }
      applyToggleResult(
        current,
        result as OverlayTargetPayload | null | undefined | void,
      );
    } catch {
      setStatus(getCopy().toggleOriginalError, true);
    }
  }

  function renderMiniRevertedCard(card: HTMLDivElement): void {
    const copy = getCopy();
    card.className = 'card card-mini';
    activeTermRowEl = null;
    activeStatusBadgeEl = null;
    activeSaveBtn = null;

    const row = doc.createElement('div');
    row.className = 'mini-pill-row';

    const label = doc.createElement('span');
    label.className = 'mini-pill-label';
    label.textContent = copy.original;
    row.appendChild(label);

    const restoreBtn = doc.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'action-btn action-btn-primary mini-restore-btn';
    restoreBtn.title = copy.showTranslationTitle;
    restoreBtn.appendChild(createSvgIcon('swap', 13, doc));
    const restoreLabel = doc.createElement('span');
    restoreLabel.textContent = copy.showTranslation;
    restoreBtn.appendChild(restoreLabel);
    restoreBtn.addEventListener('click', () => {
      void handleToggleOriginal();
    });
    row.appendChild(restoreBtn);

    card.appendChild(row);
  }

  function renderUnifiedCard(card: HTMLDivElement, payload: OverlayTargetPayload): void {
    const copy = getCopy();
    card.className = 'card';
    const word = resolveActiveWord(payload);

    // Tier 1: Focused Word / Phrase
    const tier1 = doc.createElement('div');
    tier1.className = 'tier-word';

    const header = doc.createElement('div');
    header.className = 'header';

    const termWrap = doc.createElement('div');
    termWrap.className = 'term-wrap';

    const termRow = doc.createElement('div');
    termRow.className = 'term-row';
    activeTermRowEl = termRow;
    activeStatusBadgeEl = null;

    const termEl = doc.createElement('span');
    termEl.className = 'term';
    termEl.textContent = word.surface;
    termRow.appendChild(termEl);

    if (word.reading) {
      const readingEl = doc.createElement('span');
      readingEl.className = 'reading';
      readingEl.textContent = word.reading;
      termRow.appendChild(readingEl);
    }

    if (word.isDue) {
      const dueBadge = doc.createElement('span');
      dueBadge.className = 'badge badge-due';
      dueBadge.textContent = copy.due;
      activeStatusBadgeEl = dueBadge;
      termRow.appendChild(dueBadge);
    } else if (word.isKnown) {
      const knownBadge = createKnownPill();
      activeStatusBadgeEl = knownBadge;
      termRow.appendChild(knownBadge);
    }

    termWrap.appendChild(termRow);

    if (word.gloss) {
      const glossEl = doc.createElement('div');
      glossEl.className = 'gloss';
      glossEl.textContent = word.gloss;
      termWrap.appendChild(glossEl);
    }

    header.appendChild(termWrap);

    const headerActions = doc.createElement('div');
    headerActions.className = 'header-actions';

    const speakTarget = word.lemma ? word.surface : word.targetSentence;
    const audioWordBtn = doc.createElement('button');
    audioWordBtn.type = 'button';
    audioWordBtn.className = 'icon-btn icon-audio-word';
    audioWordBtn.setAttribute('aria-label', copy.speakWordAria);
    audioWordBtn.title = copy.speakWordTitle;
    audioWordBtn.appendChild(createSvgIcon('volume', 15, doc));
    audioWordBtn.addEventListener('click', () => speakText(speakTarget));
    headerActions.appendChild(audioWordBtn);

    if (word.lemma) {
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'icon-btn icon-save-sentence';
      saveBtn.setAttribute('aria-label', copy.saveAria);
      saveBtn.setAttribute('aria-pressed', 'false');
      saveBtn.title = copy.saveTitle;
      saveBtn.appendChild(createSvgIcon('bookmark', 15, doc));
      saveBtn.addEventListener('click', () => {
        const sourceSentence =
          payload.kind === 'word_phrase'
            ? getEnclosingSentenceText(payload.element) || payload.replacement.matchedText
            : word.sourceSentence;
        void handleSaveSentence({
          lemma: word.lemma,
          reading: word.reading,
          gloss: word.gloss,
          sourceSentence,
          targetSentence: word.targetSentence,
        });
      });
      activeSaveBtn = saveBtn;
      headerActions.appendChild(saveBtn);
    } else {
      activeSaveBtn = null;
    }

    header.appendChild(headerActions);
    tier1.appendChild(header);

    if (word.lemma) {
      appendFsrsButtons(tier1, word.lemma, word.reading, word.gloss, word.fsrsCard);
    }

    card.appendChild(tier1);

    // Tier 2: Enclosing Original Context + 2-way toggle
    const tier2 = doc.createElement('div');
    tier2.className = 'tier-sentence';

    const tier2Head = doc.createElement('div');
    tier2Head.className = 'tier-sentence-head';

    const labels = doc.createElement('div');
    labels.className = 'tier-sentence-labels';

    const sourceLabel = doc.createElement('span');
    sourceLabel.className = 'source-label';
    sourceLabel.textContent = copy.original;
    labels.appendChild(sourceLabel);

    if (word.isSimplified) {
      const sep = doc.createElement('span');
      sep.className = 'source-sep';
      sep.textContent = '·';
      labels.appendChild(sep);

      const simplifyText = doc.createElement('span');
      simplifyText.textContent = copy.simplified;
      labels.appendChild(simplifyText);
    }

    tier2Head.appendChild(labels);

    const controls = doc.createElement('div');
    controls.className = 'tier-sentence-controls';

    if (word.hasSentenceAudio) {
      const audioSentBtn = doc.createElement('button');
      audioSentBtn.type = 'button';
      audioSentBtn.className = 'icon-btn icon-btn-sm icon-audio-sentence';
      audioSentBtn.setAttribute('aria-label', copy.speakSentenceAria);
      audioSentBtn.title = copy.speakSentenceTitle;
      audioSentBtn.appendChild(createSvgIcon('volume', 14, doc));
      audioSentBtn.addEventListener('click', () => speakText(word.targetSentence));
      controls.appendChild(audioSentBtn);
    }

    const toggleOrigBtn = doc.createElement('button');
    toggleOrigBtn.type = 'button';
    toggleOrigBtn.className = 'icon-btn icon-btn-text icon-toggle-original';
    toggleOrigBtn.setAttribute('aria-label', copy.toggleOriginalAria);
    toggleOrigBtn.title = copy.toggleOriginalTitle;
    toggleOrigBtn.appendChild(createSvgIcon('swap', 13, doc));
    const toggleTxt = doc.createElement('span');
    toggleTxt.textContent = copy.original;
    toggleOrigBtn.appendChild(toggleTxt);
    toggleOrigBtn.addEventListener('click', () => {
      void handleToggleOriginal();
    });
    controls.appendChild(toggleOrigBtn);

    tier2Head.appendChild(controls);
    tier2.appendChild(tier2Head);

    const sourceText = doc.createElement('div');
    sourceText.className = 'source-text';
    sourceText.textContent = word.originalDisplay;
    tier2.appendChild(sourceText);

    card.appendChild(tier2);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!visible || !activePayload) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isEditableElement(doc.activeElement) || isEditableElement(event.target)) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === 'escape') {
      event.preventDefault();
      hideImmediate();
      return;
    }

    if (key === 'o') {
      event.preventDefault();
      void handleToggleOriginal();
      return;
    }

    if (activePayload.isReverted) {
      return;
    }

    const word = resolveActiveWord(activePayload);
    if (key === 'a') {
      event.preventDefault();
      speakText(word.lemma ? word.surface : word.targetSentence);
    } else if (key === 'k' && word.lemma) {
      event.preventDefault();
      void handleMarkKnown(word.lemma, word.surface);
    } else if (key === 's' && word.lemma) {
      event.preventDefault();
      const sourceSentence =
        activePayload.kind === 'word_phrase'
          ? getEnclosingSentenceText(activePayload.element) || activePayload.replacement.matchedText
          : word.sourceSentence;
      void handleSaveSentence({
        lemma: word.lemma,
        reading: word.reading,
        gloss: word.gloss,
        sourceSentence,
        targetSentence: word.targetSentence,
      });
    } else if (
      word.lemma &&
      (key === '1' || key === '2' || key === '3' || key === '4')
    ) {
      event.preventDefault();
      const ratingMap: Record<'1' | '2' | '3' | '4', AnkiRating> = {
        '1': 'again',
        '2': 'hard',
        '3': 'good',
        '4': 'easy',
      };
      void handleRateDueWord(word.lemma, ratingMap[key], word.reading, word.gloss);
    }
  }

  doc.addEventListener('keydown', handleKeyDown);

  function show(payload: OverlayTargetPayload, anchorEl: HTMLElement): void {
    clearEnterTimer();
    clearHideTimer();
    const { card } = ensureMounted();
    activePayload = payload;
    activeAnchor = anchorEl;
    visible = true;
    card.setAttribute('aria-label', getCopy().cardAriaLabel);

    card.replaceChildren();
    if (payload.isReverted) {
      renderMiniRevertedCard(card);
    } else {
      renderUnifiedCard(card, payload);
    }

    statusEl = doc.createElement('div');
    statusEl.className = 'status-msg';
    statusEl.hidden = true;
    card.appendChild(statusEl);

    card.hidden = false;
    positionCard(card, anchorEl);
  }

  function scheduleShow(payload: OverlayTargetPayload, anchorEl: HTMLElement): void {
    clearHideTimer();
    if (visible) {
      show(payload, anchorEl);
      return;
    }
    clearEnterTimer();
    enterTimer = setTimeout(() => {
      enterTimer = null;
      show(payload, anchorEl);
    }, enterDelayMs);
  }

  function scheduleHide(): void {
    clearEnterTimer();
    if (!visible) {
      return;
    }
    clearHideTimer();
    hideTimer = setTimeout(() => {
      hideImmediate();
    }, hideDelayMs);
  }

  function hideImmediate(): void {
    clearEnterTimer();
    clearHideTimer();
    visible = false;
    activePayload = null;
    activeAnchor = null;
    activeTermRowEl = null;
    activeStatusBadgeEl = null;
    activeSaveBtn = null;
    if (cardEl) {
      cardEl.hidden = true;
    }
  }

  function destroy(): void {
    hideImmediate();
    doc.removeEventListener('keydown', handleKeyDown);
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
      shadowRoot = null;
      cardEl = null;
    }
  }

  // Keep reference clear if activeAnchor is removed externally
  void activeAnchor;

  return {
    show,
    scheduleShow,
    scheduleHide,
    hideImmediate,
    isVisible: () => visible,
    destroy,
  };
}
