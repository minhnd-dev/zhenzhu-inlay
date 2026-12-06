import { getUiCopy } from '../shared/i18n.js';
import { isSupportedImmersionPair } from '../shared/languages.js';
import { createLogger } from '../shared/logger.js';
import {
  CLOUD_SESSION_STORAGE_KEY,
  DEFAULT_SETTINGS,
  getSettings,
  isHostDisabled,
  MANAGED_CLOUD_BASE_URL,
  parseSettings,
  SETTINGS_STORAGE_KEY,
} from '../shared/settings.js';
import { isCloudTurnstileUrl } from '../shared/turnstile.js';
import type {
  BlockTransformError,
  BlockTransformResult,
  ExtensionMessage,
  ExtensionResponse,
  ExtensionResponseDataByType,
  InlaySkipReason,
  Settings,
  SourceLang,
  TabStatusBadgeState,
  ViewportBlock,
} from '../shared/types.js';
import { KEY_SLOTS, LLM_PROVIDERS } from '../shared/types.js';
import {
  applySentenceBlock,
  applyWordPhraseBlock,
  getOverlayTargetPayload,
  markLemmaKnownLive,
  PROTECTED_SELECTOR,
  pruneDisconnectedBlocks,
  revertAll,
  revertBlock,
  setAltPeekActive,
  toggleTargetOriginal,
  type ApplyDomOptions,
} from './dom-engine.js';
import { detectPageLanguage, extractViewportBlockText } from './lang-detect.js';
import { createOverlayController, type OverlayController } from './overlay.js';
import { createToastController, TOAST_HOST_ID, type ToastController } from './toast.js';
import { attachTurnstileBridge } from './turnstile-bridge.js';
import { errorName, InlayError } from '../shared/errors.js';
import { unwrapResponse } from '../shared/extension-response.js';

const log = createLogger('inlay.content');

const BLOCK_SELECTOR =
  'p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, td, th, dd, dt, [data-testid="tweetText"], [data-testid="UserDescription"], [data-testid="postText"]';
const PURE_URL_RE = /^https?:\/\/\S+$/i;
const MIN_BLOCK_CHARS = 20;
const MAX_BLOCK_CHARS = 1500;
const MAX_BATCH_BLOCKS = 6;
const BATCH_FLUSH_DELAY_MS = 250;
const MUTATION_DEBOUNCE_MS = 250;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 10_000;
const MIN_RATE_LIMIT_COOLDOWN_MS = 5_000;
const MAX_RATE_LIMIT_COOLDOWN_MS = 60_000;

interface CachedBlockEntry {
  text: string;
  result: BlockTransformResult;
}

export interface InlayPingResponse {
  ok: true;
  hostname: string;
  pageLang: SourceLang | null;
  activeBlocks: number;
  lastError: BlockTransformError | null;
  offlineFallback: 'daily_quota' | null;
  skipReason?: InlaySkipReason;
}

async function sendRuntimeMessage<T extends ExtensionMessage['type']>(
  message: Extract<ExtensionMessage, { type: T }>,
): Promise<ExtensionResponse<T>> {
  return chrome.runtime.sendMessage(message) as Promise<ExtensionResponse<T>>;
}

/**
 * The data of a background call, or an InlayError carrying the background's code. A call that
 * cannot reach the service worker (the extension was reloaded or updated) is `unavailable`.
 */
async function requestBackground<T extends ExtensionMessage['type']>(
  message: Extract<ExtensionMessage, { type: T }>,
): Promise<ExtensionResponseDataByType[T]> {
  let response: ExtensionResponse<T> | undefined;
  try {
    response = await sendRuntimeMessage(message);
  } catch (err) {
    throw new InlayError('unavailable', 'Inlay restarted. Reload the page and try again.', {
      cause: err,
    });
  }
  return unwrapResponse(response);
}

function isTargetLanguageElement(el: Element, targetLang: Settings['targetLang']): boolean {
  const langAttr = el.getAttribute('lang')?.trim().toLowerCase();
  if (!langAttr) return false;
  const primary = langAttr.split(/[-_]/)[0];
  return primary === targetLang;
}

function isEligibleBlock(el: Element, targetLang?: Settings['targetLang']): boolean {
  if (!el.isConnected) return false;
  if (el.closest(PROTECTED_SELECTOR)) return false;
  if (targetLang && isTargetLanguageElement(el, targetLang)) return false;
  const text = extractViewportBlockText(el);
  if (PURE_URL_RE.test(text)) return false;
  return text.length >= MIN_BLOCK_CHARS && text.length <= MAX_BLOCK_CHARS;
}

export interface ContentControllerHandle {
  destroy(): void;
}

export function startContentController(): ContentControllerHandle {
  if (
    typeof window !== 'undefined' &&
    isCloudTurnstileUrl(window.location.href, MANAGED_CLOUD_BASE_URL)
  ) {
    const detachBridge = attachTurnstileBridge({
      sendComplete: (turnstileToken) =>
        sendRuntimeMessage({
          type: 'COMPLETE_CLOUD_TURNSTILE',
          payload: { turnstileToken },
        }),
    });
    return {
      destroy(): void {
        detachBridge();
      },
    };
  }

  let settings: Settings = { ...DEFAULT_SETTINGS };
  let pageLang: SourceLang | null = null;
  let lastError: BlockTransformError | null = null;
  let offlineFallback: 'daily_quota' | null = null;
  let offlineFallbackUntilMs: number | null = null;
  let isActive = false;
  let onboardingReady = true;
  let currentBadgeState: TabStatusBadgeState = 'idle';
  let sessionGeneration = 0;
  let nextBlockSeq = 0;

  const blockIds = new WeakMap<Element, string>();
  const idToElement = new Map<string, Element>();
  const blockCache = new Map<Element, CachedBlockEntry>();
  let originalBlockText = new WeakMap<Element, string>();
  const observedBlocks = new Set<Element>();
  const pendingQueue = new Set<Element>();
  const inFlightBlocks = new Set<Element>();

  let intersectionObserver: IntersectionObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let langRetryObserver: MutationObserver | null = null;
  let batchTimer: ReturnType<typeof setTimeout> | null = null;
  let mutationTimer: ReturnType<typeof setTimeout> | null = null;
  let langRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let rateLimitTimer: ReturnType<typeof setTimeout> | null = null;
  let isBatchInFlight = false;
  let rateLimitResumeAt = 0;
  let lightScrollCounter = 0;

  function applyKnownLemmaToCacheAndDom(lemma: string): void {
    markLemmaKnownLive(lemma, settings.readingMode, document);
    for (const cached of blockCache.values()) {
      if (cached.result.spanReplacements) {
        cached.result.spanReplacements = cached.result.spanReplacements.filter(
          (rep) => rep.lemma !== lemma,
        );
      }
      for (const st of cached.result.sentenceTransforms ?? []) {
        for (const tok of st.tokens) {
          if (tok.lemma === lemma) {
            tok.isKnown = true;
            tok.isLearningTarget = false;
            tok.isDue = false;
          }
        }
      }
    }
  }

  const overlay: OverlayController = createOverlayController({
    getTargetLang: () => settings.targetLang,
    getNativeLang: () => settings.nativeLang,
    getPageHost: () => window.location.hostname,
    onToggleOriginal: (el) => {
      const toggled = toggleTargetOriginal(el);
      return toggled?.payload;
    },
    onMarkKnown: async (input) => {
      await requestBackground({ type: 'MARK_KNOWN', payload: input });
      applyKnownLemmaToCacheAndDom(input.lemma);
    },
    onSaveSentence: async (input) => {
      const saved = await requestBackground({
        type: 'SAVE_SENTENCE',
        payload: {
          ...input,
          enqueueAnki: settings.ankiConnectEnabled,
        },
      });
      return { syncStatus: saved.syncStatus };
    },
    onRateDueWord: async (input) => {
      const rated = await requestBackground({ type: 'RATE_DUE_WORD', payload: input });
      const updated = rated.updatedCard.fsrsCard;
      for (const cached of blockCache.values()) {
        for (const rep of cached.result.spanReplacements ?? []) {
          if (rep.lemma === input.lemma) {
            rep.fsrsCard = updated;
          }
        }
        for (const st of cached.result.sentenceTransforms ?? []) {
          for (const tok of st.tokens) {
            if (tok.lemma === input.lemma) {
              tok.fsrsCard = updated;
            }
          }
        }
      }
      if (input.rating === 'easy') {
        applyKnownLemmaToCacheAndDom(input.lemma);
      }
      return { updatedCard: updated };
    },
  });

  const domOptions: ApplyDomOptions = {};

  function isBadgeCleared(state: TabStatusBadgeState): boolean {
    return state === 'idle' || state === 'active';
  }

  function setTabBadge(state: TabStatusBadgeState): void {
    if (
      state === currentBadgeState ||
      (isBadgeCleared(state) && isBadgeCleared(currentBadgeState))
    ) {
      currentBadgeState = state;
      return;
    }
    currentBadgeState = state;
    void sendRuntimeMessage({
      type: 'SET_TAB_STATUS_BADGE',
      payload: { state },
    }).catch(() => {
      // Ignore badge IPC failure when service worker is unavailable.
    });
  }

  const toast: ToastController = createToastController({
    getNativeLang: () => settings.nativeLang,
    onRetry: async () => {
      lastError = null;
      toast.resetSession();
      await startOrRestartImmersion({ flushNow: true });
    },
    onOpenSettings: () => {
      void sendRuntimeMessage({ type: 'OPEN_OPTIONS_PAGE' }).catch(() => {});
    },
    onOpenAiSettings: () => {
      void sendRuntimeMessage({ type: 'OPEN_OPTIONS_PAGE', payload: { hash: 'pro' } }).catch(
        () => {},
      );
    },
    onVerifyHuman: () => {
      void sendRuntimeMessage({ type: 'OPEN_CLOUD_TURNSTILE' }).catch(() => {});
    },
  });

  function resolveInlayTarget(eventTarget: EventTarget | null): HTMLElement | null {
    if (!eventTarget || typeof eventTarget !== 'object' || !('nodeType' in eventTarget)) {
      return null;
    }
    const node = eventTarget as Node;
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    if (!el) return null;
    const matched = el.closest('.inlay-word, .inlay-token, .inlay-sentence-wrap, .inlay-reverted');
    return matched instanceof HTMLElement ? matched : null;
  }

  function onDelegatedMouseOver(event: MouseEvent): void {
    const targetEl = resolveInlayTarget(event.target);
    if (!targetEl) return;
    const payload = getOverlayTargetPayload(targetEl);
    if (!payload) return;
    overlay.scheduleShow(payload, targetEl);
  }

  function onDelegatedMouseOut(event: MouseEvent): void {
    const fromEl = resolveInlayTarget(event.target);
    if (!fromEl) return;
    const toEl = resolveInlayTarget(event.relatedTarget);
    if (toEl && toEl === fromEl) {
      return;
    }
    overlay.scheduleHide();
  }

  function onDelegatedFocusIn(event: FocusEvent): void {
    const targetEl = resolveInlayTarget(event.target);
    if (!targetEl) return;
    const payload = getOverlayTargetPayload(targetEl);
    if (!payload) return;
    overlay.show(payload, targetEl);
  }

  function onDelegatedFocusOut(event: FocusEvent): void {
    const fromEl = resolveInlayTarget(event.target);
    if (!fromEl) return;
    const toEl = resolveInlayTarget(event.relatedTarget);
    if (toEl && toEl === fromEl) {
      return;
    }
    overlay.scheduleHide();
  }

  let altPeeking = false;

  function isEditableTarget(target: EventTarget | null): boolean {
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

  function onGlobalKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Alt' || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (!isActive || isEditableTarget(document.activeElement) || isEditableTarget(event.target)) {
      return;
    }
    if (!altPeeking) {
      altPeeking = true;
      overlay.hideImmediate();
      setAltPeekActive(true, document);
    }
  }

  function onGlobalKeyUp(event: KeyboardEvent): void {
    if (event.key === 'Alt' && altPeeking) {
      altPeeking = false;
      setAltPeekActive(false, document);
    }
  }

  function onWindowBlur(): void {
    if (altPeeking) {
      altPeeking = false;
      setAltPeekActive(false, document);
    }
  }

  document.addEventListener('mouseover', onDelegatedMouseOver);
  document.addEventListener('mouseout', onDelegatedMouseOut);
  document.addEventListener('focusin', onDelegatedFocusIn);
  document.addEventListener('focusout', onDelegatedFocusOut);
  document.addEventListener('keydown', onGlobalKeyDown);
  document.addEventListener('keyup', onGlobalKeyUp);
  window.addEventListener('blur', onWindowBlur);

  function getOrAssignBlockId(el: Element): string {
    let id = blockIds.get(el);
    if (!id) {
      nextBlockSeq += 1;
      id = `blk_${nextBlockSeq}`;
      blockIds.set(el, id);
    }
    idToElement.set(id, el);
    return id;
  }

  function applyResultToBlock(block: Element, result: BlockTransformResult): void {
    if (!block.isConnected || !isActive) return;

    if (result.error) {
      lastError = result.error;
    }

    const applyOpts: ApplyDomOptions = {
      ...domOptions,
      targetLang: settings.targetLang,
      nativeLang: settings.nativeLang,
    };

    if (
      result.mode === 'word_phrase' &&
      result.spanReplacements &&
      (!result.error || result.spanReplacements.length > 0)
    ) {
      applyWordPhraseBlock(block, result.spanReplacements, settings.readingMode, applyOpts);
    } else if (
      result.mode === 'sentence_paragraph' &&
      result.sentenceTransforms &&
      (!result.error || result.sentenceTransforms.length > 0)
    ) {
      applySentenceBlock(block, result.sentenceTransforms, settings.readingMode, applyOpts);
    }
  }

  function rerenderCachedBlocks(): void {
    for (const [block, entry] of blockCache.entries()) {
      if (!block.isConnected) {
        blockCache.delete(block);
        continue;
      }
      applyResultToBlock(block, entry.result);
    }
  }

  function pruneDisconnectedEntries(): void {
    for (const [id, el] of idToElement.entries()) {
      if (!el.isConnected) {
        idToElement.delete(id);
      }
    }
    for (const el of blockCache.keys()) {
      if (!el.isConnected) {
        blockCache.delete(el);
      }
    }
    for (const el of observedBlocks) {
      if (!el.isConnected) {
        intersectionObserver?.unobserve(el);
        observedBlocks.delete(el);
      }
    }
    for (const el of pendingQueue) {
      if (!el.isConnected) {
        pendingQueue.delete(el);
        originalBlockText.delete(el);
      }
    }
    pruneDisconnectedBlocks();
  }

  function isNearViewport(el: Element): boolean {
    if (!el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    const viewH = window.innerHeight || 768;
    return rect.bottom >= -300 && rect.top <= viewH + 300;
  }

  function scheduleRateLimitResume(delayMs: number): void {
    if (!isActive || rateLimitTimer !== null || rateLimitResumeAt === Infinity) {
      return;
    }
    const scheduledGen = sessionGeneration;
    rateLimitTimer = setTimeout(() => {
      if (scheduledGen !== sessionGeneration || !isActive) {
        return;
      }
      rateLimitTimer = null;
      rateLimitResumeAt = 0;
    lightScrollCounter = 0;
      if (pendingQueue.size > 0) {
        scheduleBatchFlush();
      }
    }, delayMs);
  }

  function applyRateLimitBackoff(retryAfterMs: number | undefined): void {
    if (rateLimitTimer !== null) {
      clearTimeout(rateLimitTimer);
      rateLimitTimer = null;
    }
    if (retryAfterMs !== undefined && retryAfterMs > MAX_RATE_LIMIT_COOLDOWN_MS) {
      rateLimitResumeAt = Infinity;
      return;
    }
    const waitMs = Math.max(
      MIN_RATE_LIMIT_COOLDOWN_MS,
      Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS),
    );
    rateLimitResumeAt = Date.now() + waitMs;
    scheduleRateLimitResume(waitMs);
  }

  function requeueBlocksIfPending(elements: readonly Element[]): void {
    for (const el of elements) {
      if (el.isConnected && !blockCache.has(el)) {
        pendingQueue.add(el);
      }
    }
  }

  function deferCloudSentenceBatch(): boolean {
    return document.visibilityState === 'hidden' &&
      settings.depth >= 3 && settings.translationProvider === 'inlay_cloud';
  }

  function scheduleBatchFlush(): void {
    if (!isActive || isBatchInFlight || batchTimer !== null || deferCloudSentenceBatch()) return;
    if (rateLimitResumeAt === Infinity) return;
    const now = Date.now();
    if (rateLimitResumeAt > now) {
      scheduleRateLimitResume(rateLimitResumeAt - now);
      return;
    }
    batchTimer = setTimeout(() => {
      batchTimer = null;
      void flushBatch();
    }, BATCH_FLUSH_DELAY_MS);
  }

  async function flushBatch(): Promise<void> {
    if (!isActive || !pageLang || pendingQueue.size === 0 || isBatchInFlight || deferCloudSentenceBatch()) {
      return;
    }
    if (rateLimitResumeAt === Infinity) {
      return;
    }
    const now = Date.now();
    if (rateLimitResumeAt > now) {
      scheduleRateLimitResume(rateLimitResumeAt - now);
      return;
    }

    pruneDisconnectedEntries();

    const batchElements: Element[] = [];
    const payloadBlocks: ViewportBlock[] = [];

    for (const el of pendingQueue) {
      pendingQueue.delete(el);
      if (!el.isConnected || inFlightBlocks.has(el)) {
        continue;
      }

      // Never re-extract DOM text from an already-transformed cached block.
      const cached = blockCache.get(el);
      if (cached) {
        intersectionObserver?.unobserve(el);
        observedBlocks.delete(el);
        continue;
      }

      if (!isEligibleBlock(el, settings.targetLang)) {
        continue;
      }
      const text = originalBlockText.get(el) ?? extractViewportBlockText(el);
      if (text.length < MIN_BLOCK_CHARS || text.length > MAX_BLOCK_CHARS) {
        continue;
      }

      const blockId = getOrAssignBlockId(el);
      batchElements.push(el);
      payloadBlocks.push({ blockId, text });
      inFlightBlocks.add(el);

      if (payloadBlocks.length >= MAX_BATCH_BLOCKS) {
        break;
      }
    }

    if (payloadBlocks.length === 0) {
      return;
    }

    // In Light mode (densityPercent <= 5), incremental 1-2 block scrolls (e.g. X.com tweets)
    // translate every 3rd batch rather than translating every single tweet one-by-one.
    if (settings.depth >= 3 && settings.densityPercent <= 5 && payloadBlocks.length <= 2) {
      lightScrollCounter += 1;
      if (lightScrollCounter % 3 !== 1) {
        for (const el of batchElements) {
          inFlightBlocks.delete(el);
          intersectionObserver?.unobserve(el);
          observedBlocks.delete(el);
        }
        return;
      }
    }

    const gen = sessionGeneration;
    const activeLang = pageLang;
    const activeTarget = settings.targetLang;
    const activeDepth = settings.depth;
    const activeStyle = settings.style;
    const activeLevel = settings.level;
    isBatchInFlight = true;

    try {
      const response = await sendRuntimeMessage({
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: activeLang,
          targetLang: activeTarget,
          depth: activeDepth,
          style: activeStyle,
          level: activeLevel,
          blocks: payloadBlocks,
        },
      });

      if (gen !== sessionGeneration || !isActive) {
        return;
      }

      if (!response.ok) {
        offlineFallback = null;
        offlineFallbackUntilMs = null;
        lastError = {
          code: response.error.code,
          message: response.error.message,
          retryable: response.error.retryable,
          ...(response.error.retryAfterMs !== undefined
            ? { retryAfterMs: response.error.retryAfterMs }
            : {}),
        };
        if (response.error.code === 'rate_limited') {
          requeueBlocksIfPending(batchElements);
          applyRateLimitBackoff(response.error.retryAfterMs);
        }
        toast.showError(lastError);
        setTabBadge('error');
        return;
      }

      lastError = null;
      let firstError: BlockTransformError | null = null;
      let maxRateLimitError: BlockTransformError | null = null;
      let maxRateLimitMs = -1;
      const textById = new Map(payloadBlocks.map((b) => [b.blockId, b.text]));

      for (const result of response.data.blockResults) {
        if (result.error) {
          if (!firstError) {
            firstError = result.error;
          }
          if (result.error.code === 'rate_limited') {
            const candidateMs = result.error.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS;
            if (!maxRateLimitError || candidateMs > maxRateLimitMs) {
              maxRateLimitError = result.error;
              maxRateLimitMs = candidateMs;
            }
          }
        }
        const el = idToElement.get(result.blockId);
        if (!el || !el.isConnected) continue;
        const text = textById.get(result.blockId) ?? '';
        if (!result.error) {
          blockCache.set(el, { text, result });
          intersectionObserver?.unobserve(el);
          observedBlocks.delete(el);
        } else if (result.error.code === 'rate_limited') {
          pendingQueue.add(el);
        }
        if (text && !originalBlockText.has(el)) {
          originalBlockText.set(el, text);
        }
        applyResultToBlock(el, result);
      }

      const batchError = maxRateLimitError ?? firstError;
      if (batchError) {
        offlineFallback = null;
        offlineFallbackUntilMs = null;
        lastError = batchError;
        if (maxRateLimitError) {
          applyRateLimitBackoff(maxRateLimitError.retryAfterMs);
        }
        toast.showError(batchError);
        setTabBadge('error');
      } else if (response.data.offlineFallback === 'daily_quota') {
        offlineFallback = 'daily_quota';
        offlineFallbackUntilMs = response.data.offlineFallbackUntilMs ?? null;
        lastError = null;
        setTabBadge('active');
        const uiCopy = getUiCopy(settings.nativeLang);
        toast.showInfo('offline_daily_quota', {
          title: uiCopy.toast.offlineFallbackTitle,
          detail: uiCopy.toast.offlineFallbackDetail,
          showSettings: true,
        });
      } else {
        if (response.data.providerUsed !== 'local_only') {
          offlineFallback = null;
          offlineFallbackUntilMs = null;
          toast.hide();
          toast.resetSession();
        } else if (
          offlineFallback !== null &&
          offlineFallbackUntilMs !== null &&
          Date.now() >= offlineFallbackUntilMs
        ) {
          offlineFallback = null;
          offlineFallbackUntilMs = null;
          toast.hide();
          toast.resetSession();
        } else if (offlineFallback === null) {
          toast.hide();
          toast.resetSession();
        }
        setTabBadge('active');
      }
    } catch (err) {
      if (gen !== sessionGeneration || !isActive) {
        return;
      }
      log.warn('viewport_process_failed', {
        errorName: errorName(err),
      });
      offlineFallback = null;
      offlineFallbackUntilMs = null;
      lastError = {
        code: 'unavailable',
        message: 'Inlay service temporarily unreachable — your local data is safe.',
        retryable: true,
      };
      toast.showError(lastError);
      setTabBadge('error');
    } finally {
      if (gen === sessionGeneration) {
        isBatchInFlight = false;
        for (const el of batchElements) {
          inFlightBlocks.delete(el);
        }
        if (
          isActive &&
          pendingQueue.size > 0 &&
          rateLimitResumeAt !== Infinity &&
          rateLimitResumeAt <= Date.now()
        ) {
          scheduleBatchFlush();
        }
      }
    }
  }

  function observeCandidateBlock(el: Element): void {
    if (
      !isActive ||
      observedBlocks.has(el) ||
      blockCache.has(el) ||
      !isEligibleBlock(el, settings.targetLang)
    ) {
      return;
    }
    observedBlocks.add(el);
    if (intersectionObserver) {
      intersectionObserver.observe(el);
    } else {
      pendingQueue.add(el);
      scheduleBatchFlush();
    }
  }

  function scanRoot(root: ParentNode): void {
    if (!isActive) return;
    if (root instanceof Element && root.matches(BLOCK_SELECTOR)) {
      observeCandidateBlock(root);
    }
    const candidates = root.querySelectorAll(BLOCK_SELECTOR);
    for (const el of candidates) {
      observeCandidateBlock(el);
    }
  }

  function teardownObserversAndRevert(): void {
    sessionGeneration += 1;
    isActive = false;
    isBatchInFlight = false;
    offlineFallback = null;
    offlineFallbackUntilMs = null;
    rateLimitResumeAt = 0;
    lightScrollCounter = 0;
    if (batchTimer !== null) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }
    if (mutationTimer !== null) {
      clearTimeout(mutationTimer);
      mutationTimer = null;
    }
    if (langRetryTimer !== null) {
      clearTimeout(langRetryTimer);
      langRetryTimer = null;
    }
    if (rateLimitTimer !== null) {
      clearTimeout(rateLimitTimer);
      rateLimitTimer = null;
    }
    intersectionObserver?.disconnect();
    intersectionObserver = null;
    mutationObserver?.disconnect();
    mutationObserver = null;
    langRetryObserver?.disconnect();
    langRetryObserver = null;
    pendingQueue.clear();
    inFlightBlocks.clear();
    observedBlocks.clear();
    blockCache.clear();
    originalBlockText = new WeakMap<Element, string>();
    idToElement.clear();
    overlay.hideImmediate();
    toast.hide();
    toast.resetSession();
    setTabBadge('idle');
    if (altPeeking) {
      altPeeking = false;
      setAltPeekActive(false, document);
    }
    revertAll(document);
  }

  async function canRunWithCurrentOnboarding(): Promise<boolean> {
    if (settings.onboardingComplete || settings.level !== 'none') {
      return true;
    }
    try {
      const dash = await sendRuntimeMessage({
        type: 'GET_DASHBOARD_STATE',
        payload: { targetLang: settings.targetLang },
      });
      return dash.ok && dash.data.knownCount > 0;
    } catch {
      // Fail closed when the background worker is unreachable during startup check.
      return false;
    }
  }

  async function startOrRestartImmersion(options: { flushNow?: boolean } = {}): Promise<void> {
    teardownObserversAndRevert();
    const startGen = sessionGeneration;
    lastError = null;

    const hostname = window.location.hostname;
    if (!settings.enabled || isHostDisabled(hostname, settings.disabledHosts)) {
      onboardingReady = true;
      return;
    }

    const ready = await canRunWithCurrentOnboarding();
    onboardingReady = ready;
    if (!ready || startGen !== sessionGeneration) {
      return;
    }

    pageLang = detectPageLanguage(document);
    if (!pageLang) {
      if (typeof MutationObserver !== 'undefined' && document.body) {
        const retryGen = sessionGeneration;
        langRetryObserver = new MutationObserver(() => {
          if (langRetryTimer !== null) {
            clearTimeout(langRetryTimer);
          }
          langRetryTimer = setTimeout(() => {
            langRetryTimer = null;
            if (retryGen !== sessionGeneration) return;
            if (detectPageLanguage(document) !== null) {
              langRetryObserver?.disconnect();
              langRetryObserver = null;
              void startOrRestartImmersion();
            }
          }, MUTATION_DEBOUNCE_MS);
        });
        langRetryObserver.observe(document.body, { childList: true, subtree: true });
      }
      return;
    }

    if (
      !isSupportedImmersionPair(pageLang, settings.targetLang) &&
      (pageLang as string) !== (settings.targetLang as string)
    ) {
      isActive = false;
      return;
    }

    isActive = true;

    if (typeof IntersectionObserver !== 'undefined') {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const target = entry.target;
            if (!target.isConnected) {
              intersectionObserver?.unobserve(target);
              observedBlocks.delete(target);
              blockCache.delete(target);
              originalBlockText.delete(target);
              const blockId = blockIds.get(target);
              if (blockId) idToElement.delete(blockId);
              revertBlock(target);
              continue;
            }
            if (blockCache.has(target)) {
              intersectionObserver?.unobserve(target);
              observedBlocks.delete(target);
              continue;
            }
            if (!observedBlocks.has(target) && !isEligibleBlock(target, settings.targetLang)) {
              continue;
            }
            pendingQueue.add(target);
          }
          if (pendingQueue.size > 0) {
            scheduleBatchFlush();
          }
        },
        { rootMargin: '300px 0px' },
      );
    }

    if (typeof MutationObserver !== 'undefined' && document.body) {
      const pendingRoots = new Set<Element>();
      mutationObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType === 1) {
              const el = node as Element;
              if (
                !el.closest('#inlay-overlay-host') &&
                !el.closest(`#${TOAST_HOST_ID}`) &&
                !el.closest('.inlay-token, .inlay-sentence-wrap, .inlay-word, .inlay-reverted') &&
                !el.matches('.inlay-token, .inlay-sentence-wrap, .inlay-word, .inlay-reverted, ruby, rt, rp')
              ) {
                pendingRoots.add(el);
              }
            }
          }
        }
        if (pendingRoots.size === 0) return;
        if (mutationTimer !== null) {
          clearTimeout(mutationTimer);
        }
        mutationTimer = setTimeout(() => {
          mutationTimer = null;
          pruneDisconnectedEntries();
          for (const root of pendingRoots) {
            if (root.isConnected) {
              scanRoot(root);
            }
          }
          pendingRoots.clear();
        }, MUTATION_DEBOUNCE_MS);
      });
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    scanRoot(document);

    if (options.flushNow) {
      if (batchTimer !== null) {
        clearTimeout(batchTimer);
        batchTimer = null;
      }
      for (const el of observedBlocks) {
        if (!blockCache.has(el) && isNearViewport(el)) {
          pendingQueue.add(el);
        }
      }
      await flushBatch();
    }
  }

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible' && pendingQueue.size > 0) scheduleBatchFlush();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onStorageChanged: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (
    changes,
    areaName,
  ) => {
    if (areaName !== 'local') {
      return;
    }
    if (
      changes[CLOUD_SESSION_STORAGE_KEY]?.newValue &&
      (lastError?.action === 'verify_human' || lastError?.action === 'upgrade_pro')
    ) {
      lastError = null;
      toast.resetSession();
      toast.hide();
      void startOrRestartImmersion({ flushNow: true });
      return;
    }
    if (!changes[SETTINGS_STORAGE_KEY]) {
      return;
    }
    const prev = settings;
    settings = parseSettings(changes[SETTINGS_STORAGE_KEY].newValue);

    const hostname = window.location.hostname;
    if (!settings.enabled || isHostDisabled(hostname, settings.disabledHosts)) {
      teardownObserversAndRevert();
      return;
    }

    const needsFullReprocess =
      !isActive ||
      prev.nativeLang !== settings.nativeLang ||
      prev.targetLang !== settings.targetLang ||
      prev.level !== settings.level ||
      prev.depth !== settings.depth ||
      prev.style !== settings.style ||
      prev.densityPercent !== settings.densityPercent ||
      prev.confidenceThreshold !== settings.confidenceThreshold ||
      prev.wordSenseProvider !== settings.wordSenseProvider ||
      prev.wordSenseModel !== settings.wordSenseModel ||
      prev.translationProvider !== settings.translationProvider ||
      prev.translationModel !== settings.translationModel ||
      prev.systemOneUrl !== settings.systemOneUrl ||
      KEY_SLOTS.some((slot) => prev.apiKeys[slot] !== settings.apiKeys[slot]) ||
      LLM_PROVIDERS.some((p) => prev.llmBaseUrls[p] !== settings.llmBaseUrls[p]) ||
      prev.onboardingComplete !== settings.onboardingComplete;

    if (needsFullReprocess) {
      void startOrRestartImmersion();
      return;
    }

    if (prev.readingMode !== settings.readingMode) {
      rerenderCachedBlocks();
    }
  };
  chrome.storage.onChanged.addListener(onStorageChanged);

  function computeSkipReason(resolvedPageLang: SourceLang | null): InlaySkipReason | undefined {
    if (!settings.enabled) {
      return 'disabled';
    }
    if (isHostDisabled(window.location.hostname, settings.disabledHosts)) {
      return 'host_paused';
    }
    if (!onboardingReady) {
      return 'onboarding_needed';
    }
    if (!resolvedPageLang) {
      return 'unsupported_lang';
    }
    if (
      !isSupportedImmersionPair(resolvedPageLang, settings.targetLang) &&
      (resolvedPageLang as string) !== (settings.targetLang as string)
    ) {
      return 'unsupported_lang';
    }
    if (blockCache.size === 0 && !lastError) {
      return 'no_eligible_blocks';
    }
    return undefined;
  }

  const onRuntimeMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (
    message: unknown,
    _sender,
    sendResponse,
  ) => {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return false;
    }
    const msgType = (message as { type: unknown }).type;
    if (msgType === 'INLAY_PING') {
      const resolvedPageLang = pageLang ?? detectPageLanguage(document);
      const skipReason = computeSkipReason(resolvedPageLang);
      const reply: InlayPingResponse = {
        ok: true,
        hostname: window.location.hostname,
        pageLang: resolvedPageLang,
        activeBlocks: blockCache.size,
        lastError,
        offlineFallback,
        ...(skipReason !== undefined ? { skipReason } : {}),
      };
      sendResponse(reply);
      return false;
    }
    if (msgType === 'INLAY_RETRY') {
      lastError = null;
      toast.resetSession();
      void startOrRestartImmersion({ flushNow: true })
        .then(() => {
          sendResponse({ ok: true });
        })
        .catch(() => {
          // Ensure sendResponse settles even if retry initialization fails unexpectedly.
          sendResponse({ ok: false });
        });
      return true;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  void getSettings()
    .then((loaded) => {
      settings = loaded;
      void startOrRestartImmersion();
    })
    .catch((err: unknown) => {
      // Fail closed: without readable settings we cannot honour "off" or paused sites, so stay
      // idle. A later settings change (onStorageChanged) restarts immersion normally.
      log.warn('content.settings_read_failed', {
        errorName: errorName(err),
      });
    });

  return {
    destroy(): void {
      document.removeEventListener('mouseover', onDelegatedMouseOver);
      document.removeEventListener('mouseout', onDelegatedMouseOut);
      document.removeEventListener('focusin', onDelegatedFocusIn);
      document.removeEventListener('focusout', onDelegatedFocusOut);
      document.removeEventListener('keydown', onGlobalKeyDown);
      document.removeEventListener('keyup', onGlobalKeyUp);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      chrome.storage.onChanged.removeListener(onStorageChanged);
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      teardownObserversAndRevert();
      overlay.destroy();
      toast.destroy();
    },
  };
}

if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.id) {
  void startContentController();
}
