import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SentenceTransform, SerializedFsrsCard, SpanReplacement } from '../shared/types.js';
import { InlayError } from '../shared/errors.js';
import { createOverlayController, OVERLAY_HOST_ID } from './overlay.js';

const sampleCard: SerializedFsrsCard = {
  due: '2026-11-28T00:00:00.000Z',
  stability: 2.5,
  difficulty: 4.5,
  elapsed_days: 1,
  scheduled_days: 2,
  learning_steps: 0,
  reps: 2,
  lapses: 0,
  state: 2,
};

describe('createOverlayController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<p id="para">Walk to the <span id="anchor">银行</span> today.</p>';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('mounts Shadow DOM card with SVG-only icons, unified 4-button FSRS row, and grace hide timer', async () => {
    const onMarkKnown = vi.fn();
    const onSaveSentence = vi.fn().mockResolvedValue({ syncStatus: 'queued' });
    const onRateDueWord = vi.fn();

    const controller = createOverlayController({
      getTargetLang: () => 'zh',
      getPageHost: () => 'example.com',
      onMarkKnown,
      onSaveSentence,
      onRateDueWord,
    });

    const anchor = document.getElementById('anchor')!;
    const replacement: SpanReplacement = {
      spanId: 's0',
      start: 12,
      end: 16,
      matchedText: 'bank',
      replacementText: '银行',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'financial bank',
      confidence: 0.96,
      usedAi: true,
      isDue: true,
      fsrsCard: sampleCard,
    };

    controller.show({ kind: 'word_phrase', element: anchor, replacement }, anchor);
    expect(controller.isVisible()).toBe(true);

    const host = document.getElementById(OVERLAY_HOST_ID)!;
    const shadow = host.shadowRoot!;
    expect(shadow.textContent).toContain('银行');
    expect(shadow.textContent).toContain('yínháng');
    expect(shadow.textContent).toContain('Due');
    expect(shadow.textContent).toContain('Again');
    expect(shadow.textContent).toContain('Hard');
    expect(shadow.textContent).toContain('Good');
    expect(shadow.textContent).toContain('Easy');
    // Zero emoji or shortcut clutter inside buttons
    expect(shadow.textContent).not.toMatch(/[🔊✓★⇄⚠]/u);
    expect(shadow.textContent).not.toContain('(a)');
    expect(shadow.textContent).not.toContain('(s)');
    expect(shadow.textContent).not.toContain('(o)');
    expect(shadow.querySelectorAll('svg').length).toBeGreaterThanOrEqual(3);

    // Keyboard shortcut '3' rates Good
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    expect(onRateDueWord).toHaveBeenCalledWith(
      expect.objectContaining({ lemma: '银行', rating: 'good', targetLang: 'zh' }),
    );

    // Clicking Easy updates known status pill live
    const easyBtn = shadow.querySelector<HTMLButtonElement>('[data-rating="easy"]')!;
    easyBtn.click();
    await Promise.resolve();
    expect(onRateDueWord).toHaveBeenCalledWith(
      expect.objectContaining({ lemma: '银行', rating: 'easy', targetLang: 'zh' }),
    );
    expect(shadow.querySelector('.badge-known')?.textContent).toContain('Known');

    // Grace timer keeps card open for 180ms and cancels if pointer enters card
    controller.scheduleHide();
    vi.advanceTimersByTime(100);
    expect(controller.isVisible()).toBe(true);

    const card = shadow.querySelector('.card')!;
    card.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    vi.advanceTimersByTime(250);
    expect(controller.isVisible()).toBe(true);

    controller.scheduleHide();
    vi.advanceTimersByTime(190);
    expect(controller.isVisible()).toBe(false);

    controller.destroy();
  });

  it.each([
    {
      name: 'the code the background sent',
      error: new InlayError('forbidden', 'Host disabled'),
      shown: 'Could not record review rating. Inlay is turned off for this site.',
    },
    {
      name: 'a generic hint for an unexpected error, never its message',
      error: new Error('IDB internals: key path x'),
      shown: 'Could not record review rating. Try again — your saved words are safe.',
    },
  ])('explains a failed rating by $name', async ({ error, shown }) => {
    const controller = createOverlayController({
      getTargetLang: () => 'zh',
      getPageHost: () => 'example.com',
      onMarkKnown: vi.fn(),
      onSaveSentence: vi.fn(),
      onRateDueWord: vi.fn().mockRejectedValue(error),
    });
    const anchor = document.getElementById('anchor')!;
    controller.show(
      {
        kind: 'word_phrase',
        element: anchor,
        replacement: {
          spanId: 's0',
          start: 12,
          end: 16,
          matchedText: 'bank',
          replacementText: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          confidence: 1,
          usedAi: false,
          isDue: true,
          fsrsCard: sampleCard,
        },
      },
      anchor,
    );
    const shadow = document.getElementById(OVERLAY_HOST_ID)!.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>('[data-rating="good"]')!.click();
    await vi.waitFor(() => expect(shadow.textContent).toContain(shown));
    expect(shadow.textContent).not.toContain(error.message);
    controller.destroy();
  });

  it('always shows unified 4-button FSRS row for ordinary words, ignores shortcuts in inputs, and supports 2-way toggle + 120ms enter intent', () => {
    const onMarkKnown = vi.fn();
    const onSaveSentence = vi.fn().mockResolvedValue({ syncStatus: 'local_only' });
    const onRateDueWord = vi.fn();
    const onToggleOriginal = vi.fn((el: HTMLElement) => ({
      kind: 'sentence_i1' as const,
      element: el,
      transform,
      isReverted: true,
    }));

    const controller = createOverlayController({
      getTargetLang: () => 'zh',
      onMarkKnown,
      onSaveSentence,
      onRateDueWord,
      onToggleOriginal,
    });

    const input = document.createElement('input');
    document.body.appendChild(input);

    const anchor = document.getElementById('anchor')!;
    const transform: SentenceTransform = {
      sentenceId: 'sent_1',
      sourceSentence: 'I went to the bank with my friend.',
      targetSentence: '我和朋友去了银行。',
      style: 'simplify',
      triageScore: 0.9,
      unknownCount: 1,
      learningTargetCount: 1,
      hasDueWord: false,
      usedFallbackGloss: false,
      cacheHit: false,
      tokens: [
        {
          surface: '朋友',
          lemma: '朋友',
          reading: 'péngyou',
          gloss: 'friend',
          isKnown: true,
          isDue: false,
          isLearningTarget: false,
          showInlineGloss: false,
        },
        {
          surface: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          isKnown: false,
          isDue: false,
          isLearningTarget: true,
          showInlineGloss: false,
        },
      ],
    };

    // 120ms hover-enter intent delay from closed state
    controller.scheduleShow(
      { kind: 'sentence_i1', element: anchor, transform, focusedToken: transform.tokens[1] },
      anchor,
    );
    vi.advanceTimersByTime(80);
    expect(controller.isVisible()).toBe(false);

    vi.advanceTimersByTime(50);
    expect(controller.isVisible()).toBe(true);

    const shadow = document.getElementById(OVERLAY_HOST_ID)!.shadowRoot!;
    expect(shadow.querySelector('.tier-word')?.textContent).toContain('银行');
    expect(shadow.querySelectorAll('.fsrs-btn').length).toBe(4);
    expect(shadow.querySelector('.tier-sentence')?.textContent).toContain(
      'I went to the bank with my friend.',
    );
    expect(shadow.querySelector('.tier-sentence')?.textContent).toContain('Simplified');

    // Switching directly to another word while already open updates immediately (0ms)
    controller.scheduleShow(
      { kind: 'sentence_i1', element: anchor, transform, focusedToken: transform.tokens[0] },
      anchor,
    );
    expect(shadow.querySelector('.tier-word')?.textContent).toContain('朋友');
    expect(shadow.querySelector('.tier-word')?.textContent).toContain('Known');

    // Switch back to 银行 for shortcut tests
    controller.show(
      { kind: 'sentence_i1', element: anchor, transform, focusedToken: transform.tokens[1] },
      anchor,
    );

    // Shortcuts must be ignored while focus is inside an input
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    expect(onMarkKnown).not.toHaveBeenCalled();

    // Outside input, 'k' triggers mark known
    (document.activeElement as HTMLElement | null)?.blur?.();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    expect(onMarkKnown).toHaveBeenCalledWith(
      expect.objectContaining({ lemma: '银行', targetLang: 'zh' }),
    );

    // Toggle to Original via button -> switches to compact mini pill card
    const toggleBtn = shadow.querySelector<HTMLButtonElement>('.icon-toggle-original')!;
    toggleBtn.click();
    expect(onToggleOriginal).toHaveBeenCalledWith(anchor);
    expect(shadow.querySelector('.card-mini')).not.toBeNull();
    expect(shadow.textContent).toContain('Show translation');

    controller.destroy();
  });

  it('strips ruby <rt>/<rp> and .inlay-mini-gloss when saving an enclosing sentence', () => {
    document.body.innerHTML =
      '<p id="para">Walk to the <span id="anchor"><ruby>银行<rp>(</rp><rt class="inlay-rt">yínháng</rt><rp>)</rp></ruby><span class="inlay-mini-gloss">(bank)</span></span> today.</p>';
    const onMarkKnown = vi.fn();
    const onSaveSentence = vi.fn().mockResolvedValue({ syncStatus: 'local_only' });
    const onRateDueWord = vi.fn();

    const controller = createOverlayController({
      getTargetLang: () => 'zh',
      getPageHost: () => 'example.com',
      onMarkKnown,
      onSaveSentence,
      onRateDueWord,
    });

    const anchor = document.getElementById('anchor')!;
    const replacement: SpanReplacement = {
      spanId: 's0',
      start: 12,
      end: 16,
      matchedText: 'bank',
      replacementText: '银行',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      confidence: 0.96,
      usedAi: true,
      isDue: false,
    };

    controller.show({ kind: 'word_phrase', element: anchor, replacement }, anchor);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));

    expect(onSaveSentence).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSentence: 'Walk to the 银行 today.',
      }),
    );

    controller.destroy();
  });

  it('renders localized Vietnamese labels when getNativeLang returns vi', async () => {
    const onMarkKnown = vi.fn();
    const onSaveSentence = vi.fn().mockResolvedValue({ syncStatus: 'local_only' });
    const onRateDueWord = vi.fn();

    const controller = createOverlayController({
      getTargetLang: () => 'zh',
      getNativeLang: () => 'vi',
      getPageHost: () => 'example.com',
      onMarkKnown,
      onSaveSentence,
      onRateDueWord,
    });

    const anchor = document.getElementById('anchor')!;
    const transform: SentenceTransform = {
      sentenceId: 'sent_vi',
      sourceSentence: 'Tôi đi ngân hàng với bạn.',
      targetSentence: '我和朋友去了银行。',
      style: 'simplify',
      triageScore: 0.9,
      unknownCount: 1,
      learningTargetCount: 1,
      hasDueWord: true,
      usedFallbackGloss: false,
      cacheHit: false,
      tokens: [
        {
          surface: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'ngân hàng',
          isKnown: false,
          isDue: true,
          isLearningTarget: true,
          showInlineGloss: false,
          fsrsCard: sampleCard,
        },
      ],
    };

    controller.show(
      { kind: 'sentence_i1', element: anchor, transform, focusedToken: transform.tokens[0] },
      anchor,
    );

    const shadow = document.getElementById(OVERLAY_HOST_ID)!.shadowRoot!;
    expect(shadow.textContent).toContain('Cần ôn');
    expect(shadow.textContent).toContain('Học lại');
    expect(shadow.textContent).toContain('Khó');
    expect(shadow.textContent).toContain('Tốt');
    expect(shadow.textContent).toContain('Dễ');
    expect(shadow.textContent).toContain('Bản gốc');
    expect(shadow.textContent).toContain('Đơn giản hóa');
    expect(shadow.textContent).not.toMatch(/[🔊✓★⇄⚠]/u);

    expect(shadow.querySelector<HTMLButtonElement>('.icon-audio-word')?.title).toBe(
      'Phát âm từ (a)',
    );
    expect(shadow.querySelector<HTMLButtonElement>('.icon-save-sentence')?.title).toBe(
      'Lưu câu (s)',
    );
    expect(shadow.querySelector<HTMLButtonElement>('.icon-audio-sentence')?.title).toBe(
      'Phát âm cả câu',
    );
    expect(shadow.querySelector<HTMLButtonElement>('.icon-toggle-original')?.title).toBe(
      'Chuyển bản gốc / bản dịch (o)',
    );

    shadow.querySelector<HTMLButtonElement>('[data-rating="easy"]')?.click();
    await Promise.resolve();
    expect(shadow.querySelector('.badge-known')?.textContent).toContain('Đã biết');

    shadow.querySelector<HTMLButtonElement>('.icon-toggle-original')?.click();
    expect(shadow.querySelector('.card-mini')?.textContent).toContain('Bản gốc');
    expect(shadow.querySelector('.card-mini')?.textContent).toContain('Xem bản dịch');

    controller.destroy();
  });
});
