import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../shared/settings.js';
import type { ExtensionMessage, ExtensionResponse, Settings } from '../shared/types.js';
import { startContentController, type ContentControllerHandle } from './index.js';
import { OVERLAY_HOST_ID } from './overlay.js';
import { TOAST_HOST_ID } from './toast.js';

type StorageListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: string,
) => void;
type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | void;

interface FakeIoRecord {
  observed: Set<Element>;
  unobserved: Element[];
  callback: IntersectionObserverCallback;
  trigger: (els: Element[]) => void;
}

async function flushMicrotasks(ticks: number = 12): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

describe('content controller lifecycle & edge-case regressions', () => {
  let controller: ContentControllerHandle | null = null;
  let storageListeners: StorageListener[] = [];
  let runtimeListeners: RuntimeMessageListener[] = [];
  let currentSettings: Settings;
  let sendMessageSpy: ReturnType<typeof vi.fn>;
  let fakeIo: FakeIoRecord | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    storageListeners = [];
    runtimeListeners = [];
    fakeIo = null;
    currentSettings = {
      ...DEFAULT_SETTINGS,
      enabled: true,
      onboardingComplete: true,
      level: 'hsk1',
      depth: 1,
      readingMode: 'auto',
    };

    sendMessageSpy = vi.fn(async () => ({ ok: true }));

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = '300px 0px';
      readonly thresholds = [0];
      private readonly record: FakeIoRecord;

      constructor(cb: IntersectionObserverCallback) {
        this.record = {
          observed: new Set<Element>(),
          unobserved: [],
          callback: cb,
          trigger: (els) => {
            const entries = els.map((target) => ({
              target,
              isIntersecting: true,
              intersectionRatio: 1,
              boundingClientRect: target.getBoundingClientRect(),
              intersectionRect: target.getBoundingClientRect(),
              rootBounds: null,
              time: 0,
            })) as IntersectionObserverEntry[];
            cb(entries, this);
          },
        };
        fakeIo = this.record;
      }

      observe(target: Element): void {
        this.record.observed.add(target);
      }

      unobserve(target: Element): void {
        this.record.observed.delete(target);
        this.record.unobserved.push(target);
      }

      disconnect(): void {
        this.record.observed.clear();
      }

      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }

    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'test-inlay-ext',
        sendMessage: sendMessageSpy,
        onMessage: {
          addListener: (fn: RuntimeMessageListener) => {
            runtimeListeners.push(fn);
          },
          removeListener: (fn: RuntimeMessageListener) => {
            runtimeListeners = runtimeListeners.filter((l) => l !== fn);
          },
        },
      },
      storage: {
        local: {
          get: vi.fn(async (key: string) =>
            key === SETTINGS_STORAGE_KEY ? { [SETTINGS_STORAGE_KEY]: currentSettings } : {},
          ),
          set: vi.fn(async () => {}),
        },
        onChanged: {
          addListener: (fn: StorageListener) => {
            storageListeners.push(fn);
          },
          removeListener: (fn: StorageListener) => {
            storageListeners = storageListeners.filter((l) => l !== fn);
          },
        },
      },
    });
  });

  afterEach(() => {
    controller?.destroy();
    controller = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  it('fails closed and never processes the page when settings cannot be read', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const storageLocal = (chrome.storage.local as unknown as { get: ReturnType<typeof vi.fn> });
    storageLocal.get.mockRejectedValue(new Error('storage unavailable'));
    // A returning user with known words: defaults alone would pass the onboarding gate.
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) =>
      msg.type === 'GET_DASHBOARD_STATE'
        ? ({ ok: true, type: 'GET_DASHBOARD_STATE', data: { knownCount: 5 } } as never)
        : ({ ok: true, type: 'PROCESS_VIEWPORT', data: { providerUsed: 'local_only', blockResults: [] } } as never),
    );

    controller = startContentController();
    await flushMicrotasks();
    fakeIo?.trigger([document.getElementById('p1')!]);
    await vi.advanceTimersByTimeAsync(500);
    await flushMicrotasks();

    expect(fakeIo?.observed.size ?? 0).toBe(0);
    expect(sendMessageSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PROCESS_VIEWPORT' }),
    );
  });

  it('does not re-process cached transformed blocks on scroll re-entry and unobserves them', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                spanReplacements: [
                  {
                    spanId: 's0',
                    start: 24,
                    end: 28,
                    matchedText: 'bank',
                    replacementText: '银行',
                    lemma: '银行',
                    reading: 'yínháng',
                    gloss: 'financial bank',
                    confidence: 0.96,
                    usedAi: true,
                    isDue: false,
                  },
                ],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    expect(fakeIo?.observed.has(p1)).toBe(true);
    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(sendMessageSpy).toHaveBeenCalledTimes(1);
    expect(p1.querySelector('.inlay-token')?.textContent).toContain('银行');
    expect(fakeIo?.unobserved).toContain(p1);

    // Simulate scroll re-entry firing again for the already-transformed element
    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(sendMessageSpy).toHaveBeenCalledTimes(1);
  });

  it('drops stale in-flight PROCESS_VIEWPORT responses after settings change (sessionGeneration)', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    let resolveStale!: (val: ExtensionResponse<'PROCESS_VIEWPORT'>) => void;
    const stalePromise = new Promise<ExtensionResponse<'PROCESS_VIEWPORT'>>((resolve) => {
      resolveStale = resolve;
    });

    let callCount = 0;
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        callCount += 1;
        if (callCount === 1) {
          return stalePromise;
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'sentence_paragraph',
                sentenceTransforms: [
                  {
                    sentenceId: 'sent_0',
                    sourceSentence:
                      'I deposited cash at the bank and bought a fresh apple from the market.',
                    targetSentence: '我在银行存了钱并在市场买了新鲜苹果。',
                    style: 'literal',
                    triageScore: 4,
                    unknownCount: 1,
                    learningTargetCount: 1,
                    hasDueWord: false,
                    usedFallbackGloss: false,
                    cacheHit: false,
                    tokens: [
                      {
                        surface: '苹果',
                        lemma: '苹果',
                        reading: 'píngguǒ',
                        gloss: 'apple',
                        isKnown: false,
                        isDue: false,
                        isLearningTarget: true,
                        showInlineGloss: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(callCount).toBe(1);

    // User switches to depth 3 while first request is still in-flight
    currentSettings = { ...currentSettings, depth: 3 };
    for (const listener of storageListeners) {
      listener({ [SETTINGS_STORAGE_KEY]: { newValue: currentSettings } }, 'local');
    }
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(callCount).toBe(2);
    expect(p1.querySelector('.inlay-sentence-wrap')).not.toBeNull();

    // Now stale depth-1 response finally resolves; must be ignored!
    resolveStale({
      ok: true,
      type: 'PROCESS_VIEWPORT',
      data: {
        providerUsed: 'byok',
        blockResults: [
          {
            blockId: 'blk_1',
            mode: 'word_phrase',
            spanReplacements: [
              {
                spanId: 'stale',
                start: 24,
                end: 28,
                matchedText: 'bank',
                replacementText: '银行',
                lemma: '银行',
                reading: 'yínháng',
                gloss: 'bank',
                confidence: 0.99,
                usedAi: true,
                isDue: false,
              },
            ],
          },
        ],
      },
    });
    await flushMicrotasks();

    expect(p1.querySelector('.inlay-sentence-wrap')).not.toBeNull();
    expect(p1.querySelector('.inlay-token')).toBeNull();
  });

  it('onMarkKnown updates spanReplacements so readingMode rerender does not resurrect known words', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                spanReplacements: [
                  {
                    spanId: 's0',
                    start: 24,
                    end: 28,
                    matchedText: 'bank',
                    replacementText: '银行',
                    lemma: '银行',
                    reading: 'yínháng',
                    gloss: 'financial bank',
                    confidence: 0.96,
                    usedAi: true,
                    isDue: false,
                  },
                ],
              },
            ],
          },
        };
      }
      if (msg.type === 'MARK_KNOWN') {
        return {
          ok: true,
          type: 'MARK_KNOWN',
          data: { knownCount: 1, dueCount: 0, studyCount: 0, key: 'zh:银行' },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    const token = p1.querySelector<HTMLElement>('.inlay-token')!;
    expect(token).not.toBeNull();
    token.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    // Hover-enter intent delay is 120ms when closed
    await vi.advanceTimersByTimeAsync(130);

    const overlayHost = document.getElementById(OVERLAY_HOST_ID)!;
    expect(overlayHost.shadowRoot!.querySelector('.fsrs-row')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    await flushMicrotasks();

    expect(
      sendMessageSpy.mock.calls.some(([arg]) => (arg as ExtensionMessage).type === 'MARK_KNOWN'),
    ).toBe(true);

    // Changing readingMode triggers rerenderCachedBlocks() — marked-known word must stay gone
    currentSettings = { ...currentSettings, readingMode: 'always' };
    for (const listener of storageListeners) {
      listener({ [SETTINGS_STORAGE_KEY]: { newValue: currentSettings } }, 'local');
    }
    await flushMicrotasks();

    expect(p1.querySelector('.inlay-token')).toBeNull();
    expect(p1.textContent).toContain('bank');
  });

  it('INLAY_RETRY awaits retry PROCESS_VIEWPORT flush before calling sendResponse', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    let attempt = 0;
    let retryBlockId = 'blk_1';
    let resolveRetry!: (val: ExtensionResponse<'PROCESS_VIEWPORT'>) => void;
    const retryPromise = new Promise<ExtensionResponse<'PROCESS_VIEWPORT'>>((resolve) => {
      resolveRetry = resolve;
    });

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        attempt += 1;
        if (attempt === 1) {
          return {
            ok: false,
            type: 'PROCESS_VIEWPORT',
            error: {
              code: 'unavailable',
              message: 'Temporary outage',
              retryable: true,
            },
          };
        }
        retryBlockId = msg.payload.blocks[0]!.blockId;
        return retryPromise;
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    const retrySpy = vi.fn();
    const listener = runtimeListeners[0]!;
    const asyncPending = listener({ type: 'INLAY_RETRY' }, {} as chrome.runtime.MessageSender, retrySpy);
    expect(asyncPending).toBe(true);

    await flushMicrotasks();
    // Must NOT resolve sendResponse before the retry PROCESS_VIEWPORT completes!
    expect(attempt).toBe(2);
    expect(retrySpy).not.toHaveBeenCalled();

    resolveRetry({
      ok: true,
      type: 'PROCESS_VIEWPORT',
      data: {
        providerUsed: 'byok',
        blockResults: [
          {
            blockId: retryBlockId,
            mode: 'word_phrase',
            spanReplacements: [
              {
                spanId: 's0',
                start: 24,
                end: 28,
                matchedText: 'bank',
                replacementText: '银行',
                lemma: '银行',
                reading: 'yínháng',
                gloss: 'bank',
                confidence: 0.96,
                usedAi: true,
                isDue: false,
              },
            ],
          },
        ],
      },
    });
    await flushMicrotasks();

    expect(retrySpy).toHaveBeenCalledWith({ ok: true });

    const pingSpy = vi.fn();
    listener({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingSpy);
    expect(pingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        activeBlocks: 1,
        lastError: null,
      }),
    );
  });

  it('supports per-word delegated hover with 120ms enter intent, instant switch, and 2-way Original toggle', async () => {
    currentSettings = { ...currentSettings, depth: 3 };
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'sentence_paragraph',
                sentenceTransforms: [
                  {
                    sentenceId: 'sent_0',
                    sourceSentence:
                      'I deposited cash at the bank and bought a fresh apple from the market.',
                    targetSentence: '我在银行存了钱，还在市场买了新鲜的苹果。',
                    style: 'literal',
                    triageScore: 4,
                    unknownCount: 2,
                    learningTargetCount: 1,
                    hasDueWord: false,
                    usedFallbackGloss: false,
                    cacheHit: false,
                    tokens: [
                      {
                        surface: '银行',
                        lemma: '银行',
                        reading: 'yínháng',
                        gloss: 'bank',
                        isKnown: true,
                        isDue: false,
                        isLearningTarget: false,
                        showInlineGloss: false,
                      },
                      {
                        surface: '苹果',
                        lemma: '苹果',
                        reading: 'píngguǒ',
                        gloss: 'apple',
                        isKnown: false,
                        isDue: false,
                        isLearningTarget: true,
                        showInlineGloss: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    const words = p1.querySelectorAll<HTMLElement>('.inlay-word');
    expect(words.length).toBeGreaterThanOrEqual(8);
    const bankWord = p1.querySelector<HTMLElement>('.inlay-word[data-inlay-lemma="银行"]')!;
    const appleWord = p1.querySelector<HTMLElement>('.inlay-word[data-inlay-lemma="苹果"]')!;

    // Hovering first word waits 120ms intent delay before opening
    bankWord.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(60);
    expect(document.getElementById(OVERLAY_HOST_ID)).toBeNull();

    await vi.advanceTimersByTimeAsync(70);
    const shadow = document.getElementById(OVERLAY_HOST_ID)!.shadowRoot!;
    expect(shadow.querySelector('.tier-word')?.textContent).toContain('银行');
    expect(shadow.querySelector('.tier-word')?.textContent).toContain('Known');

    // Moving to second word switches immediately while card is open
    bankWord.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: appleWord }));
    appleWord.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(shadow.querySelector('.tier-word')?.textContent).toContain('苹果');
    expect(shadow.querySelector('.fsrs-row')).not.toBeNull();

    // Hovering punctuation inside .inlay-sentence-wrap falls back to sentence card instead of acting dead
    const wrap = p1.querySelector<HTMLElement>('.inlay-sentence-wrap')!;
    appleWord.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: wrap }));
    wrap.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(shadow.querySelector('.tier-sentence')).not.toBeNull();

    // Clicking Swap + Original toggles sentence in-place without re-calling PROCESS_VIEWPORT
    const toggleOrigBtn = shadow.querySelector<HTMLButtonElement>('.icon-toggle-original')!;
    toggleOrigBtn.click();
    await flushMicrotasks();

    expect(wrap.classList.contains('inlay-reverted')).toBe(true);
    expect(wrap.textContent).toBe(
      'I deposited cash at the bank and bought a fresh apple from the market.',
    );
    expect(shadow.querySelector('.card-mini')).not.toBeNull();

    // Clicking Show translation flips it right back without another AI call
    const restoreBtn = shadow.querySelector<HTMLButtonElement>('.mini-restore-btn')!;
    restoreBtn.click();
    await flushMicrotasks();

    expect(wrap.classList.contains('inlay-reverted')).toBe(false);
    expect(p1.querySelectorAll('.inlay-word').length).toBeGreaterThanOrEqual(8);
    expect(sendMessageSpy).toHaveBeenCalledTimes(1);
  });

  it('supports Hold Alt quick-peek to show original text and restores on Alt release, and marks Easy rating known live', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                spanReplacements: [
                  {
                    spanId: 's0',
                    start: 24,
                    end: 28,
                    matchedText: 'bank',
                    replacementText: '银行',
                    lemma: '银行',
                    reading: 'yínháng',
                    gloss: 'financial bank',
                    confidence: 0.96,
                    usedAi: true,
                    isDue: false,
                  },
                ],
              },
            ],
          },
        };
      }
      if (msg.type === 'RATE_DUE_WORD') {
        return {
          ok: true,
          type: 'RATE_DUE_WORD',
          data: {
            syncStatus: 'local_only',
            updatedCard: {
              key: 'zh:银行',
              targetLang: 'zh',
              lemma: '银行',
              reading: 'yínháng',
              gloss: 'financial bank',
              source: 'local',
              dueAt: Date.now() + 86_400_000,
              updatedAt: Date.now(),
              fsrsCard: {
                due: '2026-12-02T00:00:00.000Z',
                stability: 4.5,
                difficulty: 3.2,
                elapsed_days: 0,
                scheduled_days: 4,
                learning_steps: 0,
                reps: 1,
                lapses: 0,
                state: 2,
              },
            },
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    const token = p1.querySelector<HTMLElement>('.inlay-token')!;
    expect(token.textContent).toContain('银行');

    // Hold Alt -> flips to original text
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
    expect(token.classList.contains('inlay-alt-peek')).toBe(true);
    expect(token.textContent).toBe('bank');

    // Release Alt -> restores translated ruby node
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
    expect(token.classList.contains('inlay-alt-peek')).toBe(false);
    expect(token.querySelector('rt')?.textContent).toBe('yínháng');

    // Click Easy in FSRS row -> marks word known live
    token.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(130);
    const shadow = document.getElementById(OVERLAY_HOST_ID)!.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>('[data-rating="easy"]')!.click();
    await flushMicrotasks();

    expect(token.classList.contains('inlay-token-known')).toBe(true);
    expect(token.querySelector('rt')).toBeNull();
  });

  it('regression: renders monosemous spanReplacements in DOM even when block result also carries an error', async () => {
    document.body.innerHTML =
      '<p id="p1">She walked to the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'local_only',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                error: {
                  code: 'unavailable',
                  message: 'Cloud WSD temporarily unavailable',
                  retryable: true,
                },
                spanReplacements: [
                  {
                    spanId: 's1',
                    start: 40,
                    end: 45,
                    matchedText: 'apple',
                    replacementText: '苹果',
                    lemma: '苹果',
                    reading: 'píngguǒ',
                    gloss: 'apple',
                    confidence: 1,
                    usedAi: false,
                    isDue: false,
                  },
                ],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    const tokens = p1.querySelectorAll('.inlay-token');
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.textContent).toContain('苹果');

    const pingSpy = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingSpy);
    expect(pingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        lastError: expect.objectContaining({ code: 'unavailable' }),
      }),
    );
  });

  it('shows in-page Shadow DOM error toast and sets error badge on batch failure, then clears both on recovery', async () => {
    document.body.innerHTML =
      '<p id="p1">I deposited cash at the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    let attempt = 0;
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        attempt += 1;
        if (attempt === 1) {
          return {
            ok: false,
            type: 'PROCESS_VIEWPORT',
            error: {
              code: 'unauthenticated',
              message: 'Missing API key',
              retryable: false,
            },
          };
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                spanReplacements: [],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    // Error toast is visible and SET_TAB_STATUS_BADGE('error') was sent
    const toastHost = document.getElementById(TOAST_HOST_ID)!;
    expect(toastHost).not.toBeNull();
    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(false);
    expect(
      sendMessageSpy.mock.calls.some(
        ([arg]) =>
          (arg as ExtensionMessage).type === 'SET_TAB_STATUS_BADGE' &&
          (arg as Extract<ExtensionMessage, { type: 'SET_TAB_STATUS_BADGE' }>).payload.state ===
            'error',
      ),
    ).toBe(true);

    // Clicking Open Settings inside toast sends OPEN_OPTIONS_PAGE
    toastHost.shadowRoot!.querySelector<HTMLButtonElement>('.btn-settings')!.click();
    await flushMicrotasks();
    expect(
      sendMessageSpy.mock.calls.some(([arg]) => (arg as ExtensionMessage).type === 'OPEN_OPTIONS_PAGE'),
    ).toBe(true);

    // Retry succeeds -> hides toast and clears badge ('idle' or 'active')
    const callsBeforeRetry = sendMessageSpy.mock.calls.length;
    const retrySpy = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_RETRY' }, {} as chrome.runtime.MessageSender, retrySpy);
    await vi.advanceTimersByTimeAsync(150);
    await flushMicrotasks();

    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(true);
    const retryCalls = sendMessageSpy.mock.calls.slice(callsBeforeRetry);
    expect(
      retryCalls.some(
        ([arg]) =>
          (arg as ExtensionMessage).type === 'SET_TAB_STATUS_BADGE' &&
          ((arg as Extract<ExtensionMessage, { type: 'SET_TAB_STATUS_BADGE' }>).payload.state ===
            'idle' ||
            (arg as Extract<ExtensionMessage, { type: 'SET_TAB_STATUS_BADGE' }>).payload.state ===
              'active'),
      ),
    ).toBe(true);
  });

  it('INLAY_PING reports skipReason when page has 0 eligible blocks or unsupported lang', async () => {
    document.body.innerHTML = '<p id="short">Too short text.</p>';
    controller = startContentController();
    await flushMicrotasks();

    const pingSpy = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingSpy);
    expect(pingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        activeBlocks: 0,
        lastError: null,
        skipReason: 'no_eligible_blocks',
      }),
    );

    // Unsupported/empty page language after restarting on numeric-only page
    controller.destroy();
    document.documentElement.removeAttribute('lang');
    document.body.innerHTML = '<p id="nums">12345</p>';
    controller = startContentController();
    await flushMicrotasks();

    const pingEmptySpy = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingEmptySpy);
    expect(pingEmptySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        activeBlocks: 0,
        skipReason: 'unsupported_lang',
      }),
    );
  });

  it('waits for a hidden reading tab to become visible before requesting a Cloud sentence batch', async () => {
    currentSettings = { ...currentSettings, depth: 3, translationProvider: 'inlay_cloud' };
    document.body.innerHTML = '<p>Today we went to the library to borrow a book about languages.</p>';
    const paragraph = document.querySelector('p');
    if (!paragraph) throw new Error('Test paragraph not found');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      controller = startContentController();
      await flushMicrotasks();
      fakeIo?.trigger([paragraph]);
      await vi.advanceTimersByTimeAsync(500);
      const viewportMessage = expect.objectContaining({ type: 'PROCESS_VIEWPORT' });
      expect(sendMessageSpy).not.toHaveBeenCalledWith(viewportMessage);

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(500);
      expect(sendMessageSpy).toHaveBeenCalledWith(viewportMessage);
    } finally {
      visibility.mockRestore();
    }
  });

  it('serializes PROCESS_VIEWPORT batches so no concurrent request storm occurs on many blocks', async () => {
    const paragraphs = Array.from({ length: 14 }, (_, idx) =>
      `<p id="b${idx}">Paragraph ${idx}: I deposited cash at the bank and bought a fresh apple.</p>`,
    ).join('');
    document.body.innerHTML = paragraphs;

    const resolvers: Array<() => void> = [];
    let processCalls = 0;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        processCalls += 1;
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'word_phrase' as const,
              spanReplacements: [],
            })),
          },
        };
      }
      return { ok: true };
    });

    controller = startContentController();
    await flushMicrotasks();

    const allPs = Array.from(document.querySelectorAll('p'));
    fakeIo!.trigger(allPs);

    // Even after advancing well past BATCH_FLUSH_DELAY_MS, only ONE batch is in-flight
    await vi.advanceTimersByTimeAsync(1_000);
    await flushMicrotasks();
    expect(processCalls).toBe(1);
    expect(resolvers).toHaveLength(1);

    // Resolve batch 1 -> schedules batch 2 after 250ms
    resolvers[0]!();
    await flushMicrotasks();
    expect(processCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(2);

    // Resolve batch 2 -> schedules batch 3 (remaining 2 blocks) after 250ms
    resolvers[1]!();
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(3);

    resolvers[2]!();
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(500);
    expect(processCalls).toBe(3);
  });

  it('pauses batch flushing on rate_limited cooldown, requeues failed blocks, and pauses indefinitely on large retryAfterMs until Retry', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, idx) =>
      `<p id="r${idx}">Paragraph ${idx}: I deposited cash at the bank and bought a fresh apple.</p>`,
    ).join('');
    document.body.innerHTML = paragraphs;

    let mode: 'short_429' | 'long_429' | 'ok' = 'short_429';
    let processCalls = 0;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        processCalls += 1;
        if (mode === 'short_429') {
          return {
            ok: false,
            type: 'PROCESS_VIEWPORT',
            error: {
              code: 'rate_limited',
              message: 'Slow down',
              retryable: true,
              retryAfterMs: 8_000,
            },
          };
        }
        if (mode === 'long_429') {
          return {
            ok: false,
            type: 'PROCESS_VIEWPORT',
            error: {
              code: 'rate_limited',
              message: 'Daily quota exhausted',
              retryable: true,
              retryAfterMs: 120_000,
            },
          };
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'word_phrase' as const,
              spanReplacements: [],
            })),
          },
        };
      }
      return { ok: true };
    });

    controller = startContentController();
    await flushMicrotasks();

    const allPs = Array.from(document.querySelectorAll('p'));
    fakeIo!.trigger(allPs);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(1);

    // During 8s cooldown, no new requests are fired
    await vi.advanceTimersByTimeAsync(4_000);
    await flushMicrotasks();
    expect(processCalls).toBe(1);

    // Next attempt hits long_429 (> 60s -> Infinity pause)
    mode = 'long_429';
    await vi.advanceTimersByTimeAsync(4_500);
    await flushMicrotasks();
    expect(processCalls).toBe(2);

    // Even after 120s, auto-flushing remains paused until user clicks Retry
    mode = 'ok';
    await vi.advanceTimersByTimeAsync(120_000);
    await flushMicrotasks();
    expect(processCalls).toBe(2);

    // Explicit INLAY_RETRY clears the indefinite pause and processes remaining blocks
    const retrySpy = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_RETRY' }, {} as chrome.runtime.MessageSender, retrySpy);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(300);
    await flushMicrotasks();
    expect(processCalls).toBeGreaterThanOrEqual(3);
  });

  it('H1: superseded flushBatch finally block does not clobber active session isBatchInFlight guard', async () => {
    const paragraphs = Array.from({ length: 12 }, (_, idx) =>
      `<p id="h1_${idx}">Paragraph ${idx}: I deposited cash at the bank and bought a fresh apple.</p>`,
    ).join('');
    document.body.innerHTML = paragraphs;

    let resolveStale!: (val: ExtensionResponse<'PROCESS_VIEWPORT'>) => void;
    let resolveActive1!: (val: ExtensionResponse<'PROCESS_VIEWPORT'>) => void;
    let processCalls = 0;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        processCalls += 1;
        if (processCalls === 1) {
          return new Promise<ExtensionResponse<'PROCESS_VIEWPORT'>>((resolve) => {
            resolveStale = resolve;
          });
        }
        if (processCalls === 2) {
          return new Promise<ExtensionResponse<'PROCESS_VIEWPORT'>>((resolve) => {
            resolveActive1 = resolve;
          });
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'word_phrase' as const,
              spanReplacements: [],
            })),
          },
        };
      }
      return { ok: true };
    });

    controller = startContentController();
    await flushMicrotasks();

    const allPs = Array.from(document.querySelectorAll('p'));
    fakeIo!.trigger(allPs.slice(0, 6));
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(1);

    // Restart session (new sessionGeneration) and trigger two batches worth of blocks (12 blocks)
    currentSettings = { ...currentSettings, depth: 3 };
    for (const listener of storageListeners) {
      listener({ [SETTINGS_STORAGE_KEY]: { newValue: currentSettings } }, 'local');
    }
    await flushMicrotasks();

    fakeIo!.trigger(allPs);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(2);

    // Now the stale session 1 batch finally resolves while active batch 2 is still in-flight!
    resolveStale({
      ok: true,
      type: 'PROCESS_VIEWPORT',
      data: { providerUsed: 'byok', blockResults: [] },
    });
    await flushMicrotasks();

    // Even if more blocks intersect or time advances, batch 3 MUST NOT fire concurrently while batch 2 is still in-flight
    fakeIo!.trigger(allPs.slice(6));
    await vi.advanceTimersByTimeAsync(500);
    await flushMicrotasks();
    expect(processCalls).toBe(2);

    // Once active batch 2 finishes, batch 3 proceeds normally
    resolveActive1({
      ok: true,
      type: 'PROCESS_VIEWPORT',
      data: { providerUsed: 'byok', blockResults: [] },
    });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(3);
  });

  it('H2: partial rate_limited block re-queues with original pre-transform text instead of mutated ruby DOM', async () => {
    const originalText = 'She walked to the bank and bought a fresh apple from the market.';
    document.body.innerHTML = `<p id="p1">${originalText}</p>`;
    const p1 = document.getElementById('p1')!;

    const sentTexts: string[] = [];
    let attempt = 0;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        attempt += 1;
        sentTexts.push(msg.payload.blocks[0]!.text);
        if (attempt === 1) {
          return {
            ok: true,
            type: 'PROCESS_VIEWPORT',
            data: {
              providerUsed: 'byok',
              blockResults: [
                {
                  blockId: msg.payload.blocks[0]!.blockId,
                  mode: 'word_phrase',
                  error: {
                    code: 'rate_limited',
                    message: 'Slow down',
                    retryable: true,
                    retryAfterMs: 5_000,
                  },
                  spanReplacements: [
                    {
                      spanId: 's_apple',
                      start: 40,
                      end: 45,
                      matchedText: 'apple',
                      replacementText: '苹果',
                      lemma: '苹果',
                      reading: 'píngguǒ',
                      gloss: 'apple',
                      confidence: 1,
                      usedAi: false,
                      isDue: false,
                    },
                  ],
                },
              ],
            },
          };
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                spanReplacements: [],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(attempt).toBe(1);
    // Partial ruby token was applied to the DOM
    expect(p1.querySelector('.inlay-token')?.textContent).toContain('苹果');

    // Advance past 5s cooldown + 250ms batch flush delay -> re-queued block runs again
    await vi.advanceTimersByTimeAsync(5_500);
    await flushMicrotasks();

    expect(attempt).toBe(2);
    expect(sentTexts).toEqual([originalText, originalText]);
  });

  it('M8: scans all blockResults for highest-priority rate_limited error and clears older timer before scheduling longer backoff', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, idx) =>
      `<p id="m8_${idx}">Paragraph ${idx}: She walked to the bank and bought a fresh apple today.</p>`,
    ).join('');
    document.body.innerHTML = paragraphs;

    let attempt = 0;
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        attempt += 1;
        if (attempt === 1) {
          // Block 0 is non-rate_limited error, block 1 is 5s burst rate_limited -> must pick 5s backoff
          return {
            ok: true,
            type: 'PROCESS_VIEWPORT',
            data: {
              providerUsed: 'byok',
              blockResults: [
                {
                  blockId: msg.payload.blocks[0]!.blockId,
                  mode: 'word_phrase' as const,
                  error: { code: 'unavailable', message: 'Transient', retryable: true },
                },
                {
                  blockId: msg.payload.blocks[1]!.blockId,
                  mode: 'word_phrase' as const,
                  error: {
                    code: 'rate_limited',
                    message: 'Burst limit',
                    retryable: true,
                    retryAfterMs: 5_000,
                  },
                },
                ...msg.payload.blocks.slice(2).map((b) => ({
                  blockId: b.blockId,
                  mode: 'word_phrase' as const,
                  spanReplacements: [],
                })),
              ],
            },
          };
        }
        // Attempt 2: block 0 is 5s burst, block 1 is 120s daily cap -> must apply Infinity pause!
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase' as const,
                error: {
                  code: 'rate_limited',
                  message: 'Burst limit',
                  retryable: true,
                  retryAfterMs: 5_000,
                },
              },
              {
                blockId: msg.payload.blocks[1]!.blockId,
                mode: 'word_phrase' as const,
                error: {
                  code: 'rate_limited',
                  message: 'Daily limit',
                  retryable: true,
                  retryAfterMs: 120_000,
                },
              },
            ],
          },
        };
      }
      return { ok: true };
    });

    controller = startContentController();
    await flushMicrotasks();

    const allPs = Array.from(document.querySelectorAll('p'));
    fakeIo!.trigger(allPs);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(attempt).toBe(1);

    // Wait 5.3s for burst cooldown -> attempt 2 fires with remaining blocks
    await vi.advanceTimersByTimeAsync(5_300);
    await flushMicrotasks();
    expect(attempt).toBe(2);

    // Daily cap (> 60s) from blockResults[1] must pause indefinitely even after 120s
    await vi.advanceTimersByTimeAsync(120_000);
    await flushMicrotasks();
    expect(attempt).toBe(2);
  });

  it('M9: reprocesses open tab immediately when API key or BYOK provider/model settings change', async () => {
    document.body.innerHTML =
      '<p id="p1">She walked into the bank and bought a fresh apple from the market.</p>';
    const p1 = document.getElementById('p1')!;

    let processCalls = 0;
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        processCalls += 1;
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: [
              {
                blockId: msg.payload.blocks[0]!.blockId,
                mode: 'word_phrase',
                spanReplacements: [],
              },
            ],
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    fakeIo!.trigger([p1]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    expect(processCalls).toBe(1);

    const fieldsToTest: Array<(s: Settings) => Partial<Settings>> = [
      () => ({ wordSenseProvider: 'gemini_decision' }),
      () => ({ wordSenseModel: 'gemini-decision-1-fast' }),
      () => ({ translationProvider: 'openai' }),
      () => ({ translationModel: 'gpt-4.1-mini' }),
      (s) => ({ apiKeys: { ...s.apiKeys, gemini: 'AIzaUpdatedKey1' } }),
      (s) => ({ apiKeys: { ...s.apiKeys, system_one: 'cf-updated' } }),
      (s) => ({ llmBaseUrls: { ...s.llmBaseUrls, openai: 'https://openrouter.ai/api/v1' } }),
      () => ({ systemOneUrl: 'https://example.com/decisions' }),
    ];

    for (let i = 0; i < fieldsToTest.length; i += 1) {
      const change = fieldsToTest[i];
      if (!change) throw new Error('missing field change');
      currentSettings = { ...currentSettings, ...change(currentSettings) };
      for (const listener of storageListeners) {
        listener({ [SETTINGS_STORAGE_KEY]: { newValue: currentSettings } }, 'local');
      }
      await flushMicrotasks();
      fakeIo!.trigger([p1]);
      await vi.advanceTimersByTimeAsync(260);
      await flushMicrotasks();
      expect(processCalls).toBe(i + 2);
    }
  });

  it('enters graceful offline fallback on daily_quota without error badge, deduplicates calm info toast, keeps batches flowing, and reports via INLAY_PING', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, idx) =>
      `<p id="q${idx}">Paragraph ${idx}: She walked into the bank and picked a crisp apple today.</p>`,
    ).join('');
    document.body.innerHTML = paragraphs;

    let mode: 'offline_fallback' | 'recovered' = 'offline_fallback';
    let processCalls = 0;

    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        processCalls += 1;
        if (mode === 'offline_fallback') {
          return {
            ok: true,
            type: 'PROCESS_VIEWPORT',
            data: {
              providerUsed: 'local_only',
              offlineFallback: 'daily_quota',
              offlineFallbackUntilMs: Date.now() + 3_600_000,
              blockResults: msg.payload.blocks.map((b) => ({
                blockId: b.blockId,
                mode: 'word_phrase' as const,
                spanReplacements: [
                  {
                    spanId: `${b.blockId}_apple`,
                    start: b.text.indexOf('apple'),
                    end: b.text.indexOf('apple') + 5,
                    matchedText: 'apple',
                    replacementText: '苹果',
                    lemma: '苹果',
                    reading: 'píngguǒ',
                    gloss: 'apple',
                    confidence: 1,
                    usedAi: false,
                    isDue: false,
                  },
                ],
              })),
            },
          };
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'managed_free',
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'word_phrase' as const,
              spanReplacements: [],
            })),
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    const allPs = Array.from(document.querySelectorAll('p'));
    fakeIo!.trigger(allPs);

    // Batch 1 (6 blocks)
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    // Batch 2 (2 blocks) — must flow immediately without rate-limit pause!
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(processCalls).toBe(2);
    expect(document.querySelectorAll('.inlay-token')).toHaveLength(8);

    // Calm Cobalt info toast is shown, NOT error badge
    const toastHost = document.getElementById(TOAST_HOST_ID)!;
    expect(toastHost).not.toBeNull();
    expect(toastHost.shadowRoot!.querySelector('.toast-icon-info')).not.toBeNull();
    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(false);
    expect(
      sendMessageSpy.mock.calls.some(
        ([arg]) =>
          (arg as ExtensionMessage).type === 'SET_TAB_STATUS_BADGE' &&
          (arg as Extract<ExtensionMessage, { type: 'SET_TAB_STATUS_BADGE' }>).payload.state ===
            'error',
      ),
    ).toBe(false);

    // Dismissing toast keeps it dismissed on subsequent fallback batches
    toastHost.shadowRoot!.querySelector<HTMLButtonElement>('.dismiss-btn')!.click();
    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(true);

    const pingFallback = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingFallback);
    expect(pingFallback).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        activeBlocks: 8,
        lastError: null,
        offlineFallback: 'daily_quota',
      }),
    );

    // Triggering a fresh recovered batch clears offlineFallback to null
    mode = 'recovered';
    const extraP = document.createElement('p');
    extraP.id = 'q_extra';
    extraP.textContent = 'Extra paragraph after quota reset with enough characters to process.';
    document.body.appendChild(extraP);
    await vi.advanceTimersByTimeAsync(300);
    await flushMicrotasks();
    fakeIo!.trigger([extraP]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(processCalls).toBe(3);
    const pingRecovered = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingRecovered);
    expect(pingRecovered).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        lastError: null,
        offlineFallback: null,
      }),
    );
  });

  it('H2 regression: intervening local_only batch preserves offlineFallback info toast, INLAY_PING state, and dismissed toast state', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, idx) =>
      `<p id="h2p${idx}">Paragraph ${idx}: She walked into the bank and picked a crisp apple today.</p>`,
    ).join('');
    document.body.innerHTML = paragraphs;

    let batchSeq = 0;
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage): Promise<ExtensionResponse> => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        batchSeq += 1;
        // Batch 1 & Batch 3 return daily_quota offlineFallback; Batch 2 returns local_only without offlineFallback (e.g. L1/monosemous batch).
        const includeOfflineFallback = batchSeq === 1 || batchSeq === 3;
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'local_only',
            ...(includeOfflineFallback
              ? {
                  offlineFallback: 'daily_quota' as const,
                  offlineFallbackUntilMs: Date.now() + 3_600_000,
                }
              : {}),
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'word_phrase' as const,
              spanReplacements: [],
            })),
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    // Trigger Batch 1 (6 blocks) and Batch 2 (2 blocks)
    fakeIo!.trigger(Array.from(document.querySelectorAll('p')));
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(batchSeq).toBe(2);
    const toastHost = document.getElementById(TOAST_HOST_ID)!;
    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(false);

    const pingAfterLocalOnly = vi.fn();
    runtimeListeners[0]!({ type: 'INLAY_PING' }, {} as chrome.runtime.MessageSender, pingAfterLocalOnly);
    expect(pingAfterLocalOnly).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        offlineFallback: 'daily_quota',
      }),
    );

    // Dismiss toast, then trigger Batch 2b (local_only) and Batch 3 (offlineFallback: 'daily_quota')
    toastHost.shadowRoot!.querySelector<HTMLButtonElement>('.dismiss-btn')!.click();
    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(true);

    const extraP = document.createElement('p');
    extraP.id = 'h2p_extra';
    extraP.textContent = 'Extra paragraph after dismissal with enough characters to trigger batch 3.';
    document.body.appendChild(extraP);
    await vi.advanceTimersByTimeAsync(300);
    await flushMicrotasks();
    fakeIo!.trigger([extraP]);
    await vi.advanceTimersByTimeAsync(260);
    await flushMicrotasks();

    expect(batchSeq).toBe(3);
    expect(toastHost.shadowRoot!.querySelector('.toast')?.hasAttribute('hidden')).toBe(true);
  });

  it('discovers X.com tweetText blocks, skips same-target-language tweets, and activates after delayed SPA hydration', async () => {
    // 1. Start with an empty SPA shell (detectPageLanguage returns null initially)
    document.body.innerHTML = '<main id="timeline"></main>';

    const processedTexts: string[] = [];
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        for (const b of msg.payload.blocks) {
          processedTexts.push(b.text);
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'word_phrase' as const,
              spanReplacements: [],
            })),
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();
    expect(processedTexts).toEqual([]);

    // 2. X.com hydrates English and Chinese tweetText blocks asynchronously
    const timeline = document.getElementById('timeline')!;
    const enTweet = document.createElement('div');
    enTweet.setAttribute('data-testid', 'tweetText');
    enTweet.setAttribute('lang', 'en');
    enTweet.innerHTML = '<span>She went to the downtown bank for coffee today.</span>';

    const zhTweet = document.createElement('div');
    zhTweet.setAttribute('data-testid', 'tweetText');
    zhTweet.setAttribute('lang', 'zh');
    zhTweet.innerHTML = '<span>她今天下午去市中心的银行买了一杯热咖啡和面包。</span>';

    const urlTweet = document.createElement('div');
    urlTweet.setAttribute('data-testid', 'tweetText');
    urlTweet.innerHTML = '<span>https://example.com/very-long-link-without-text</span>';

    timeline.append(enTweet, zhTweet, urlTweet);

    // Wait for delayed language detection debounce -> restart -> batch flush
    await vi.advanceTimersByTimeAsync(300);
    await flushMicrotasks();

    fakeIo!.trigger([enTweet, zhTweet, urlTweet]);
    await vi.advanceTimersByTimeAsync(300);
    await flushMicrotasks();

    expect(processedTexts).toEqual(['She went to the downtown bank for coffee today.']);
  });

  it('strides incremental single-block scrolls in Light mode (depth >= 3, densityPercent <= 5) and sends all in Heavy mode', async () => {
    currentSettings = {
      ...currentSettings,
      depth: 3,
      densityPercent: 3,
    };
    document.body.innerHTML =
      '<div data-testid="tweetText" lang="en"><span>Tweet one is long enough to qualify for translation.</span></div>' +
      '<div data-testid="tweetText" lang="en"><span>Tweet two is long enough to qualify for translation.</span></div>' +
      '<div data-testid="tweetText" lang="en"><span>Tweet three is long enough to qualify for translation.</span></div>';

    const sentTexts: string[] = [];
    sendMessageSpy.mockImplementation(async (msg: ExtensionMessage) => {
      if (msg.type === 'PROCESS_VIEWPORT') {
        for (const b of msg.payload.blocks) {
          sentTexts.push(b.text);
        }
        return {
          ok: true,
          type: 'PROCESS_VIEWPORT',
          data: {
            providerUsed: 'byok',
            blockResults: msg.payload.blocks.map((b) => ({
              blockId: b.blockId,
              mode: 'sentence_paragraph' as const,
              sentenceTransforms: [],
            })),
          },
        };
      }
      return { ok: true, type: 'CLEAR_L1_CACHE', data: { cleared: true } };
    });

    controller = startContentController();
    await flushMicrotasks();

    const tweets = Array.from(document.querySelectorAll('[data-testid="tweetText"]'));
    for (const tweet of tweets) {
      fakeIo!.trigger([tweet]);
      await vi.advanceTimersByTimeAsync(260);
      await flushMicrotasks();
    }
    expect(sentTexts).toHaveLength(1);

    // Switching to Heavy (densityPercent: 20) translates all 3 single-tweet batches
    sentTexts.length = 0;
    const prev = currentSettings;
    currentSettings = { ...currentSettings, densityPercent: 20 };
    for (const listener of storageListeners) {
      listener(
        {
          inlay_settings: {
            oldValue: prev,
            newValue: currentSettings,
          },
        },
        'local',
      );
    }
    await flushMicrotasks();

    for (const tweet of tweets) {
      fakeIo!.trigger([tweet]);
      await vi.advanceTimersByTimeAsync(260);
      await flushMicrotasks();
    }
    expect(sentTexts).toHaveLength(3);
  });
});
