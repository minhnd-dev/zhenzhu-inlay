import 'fake-indexeddb/auto';
import {
  INLAY_CLOUD_SETTINGS,
  handleInProcess,
  openTestDb,
  ownGeminiSettings,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import { addKnownWord, getL1CacheCount, upsertDueCard } from '../shared/db.js';


describe('PROCESS_VIEWPORT: Phrase mode', () => {
  useFreshIndexedDb();

  it('Phrase mode with the user\'s LLM aligns phrases to the exact text, rejects overlaps, marks token states and caches the block', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
      ...ownGeminiSettings('AIzaTestKey123456'),
      depth: 2,
      densityPercent: 20,
    });

    await addKnownWord(db, { targetLang: 'zh', lemma: '新鲜', source: 'manual', addedAt: fixedNow });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '咖啡',
      reading: 'kāfēi',
      gloss: 'coffee',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      results: [
                        {
                          blockId: 'b0',
                          phrases: [
                            {
                              matchedText: 'fresh coffee',
                              translated: '新鲜咖啡',
                              reading: 'xīnxiān kāfēi',
                              gloss: 'fresh coffee',
                              tokens: [
                                { surface: '新鲜', lemma: '新鲜', reading: 'xīnxiān', gloss: 'fresh' },
                                { surface: '咖啡', lemma: '咖啡', reading: 'kāfēi', gloss: 'coffee' },
                              ],
                            },
                            {
                              // Overlapping with "fresh coffee" -> must be rejected
                              matchedText: 'coffee beans',
                              translated: '咖啡豆',
                              reading: 'kāfēi dòu',
                              gloss: 'coffee beans',
                              tokens: [
                                { surface: '咖啡豆', lemma: '咖啡豆', reading: 'kāfēidòu', gloss: 'coffee beans' },
                              ],
                            },
                            {
                              // Not verbatim in paragraph -> must be rejected
                              matchedText: 'nonexistent phrase',
                              translated: '不存在',
                              reading: 'bù cúnzài',
                              gloss: 'nonexistent',
                              tokens: [
                                { surface: '不存在', lemma: '不存在', reading: 'bùcúnzài', gloss: 'nonexistent' },
                              ],
                            },
                            {
                              matchedText: 'every morning',
                              translated: '每天早上',
                              reading: 'měitiān zǎoshang',
                              gloss: 'every morning',
                              tokens: [
                                { surface: '每天', lemma: '每天', reading: 'měitiān', gloss: 'every day' },
                                { surface: '早上', lemma: '早上', reading: 'zǎoshang', gloss: 'morning' },
                              ],
                            },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const paragraph = 'She buys fresh coffee beans at the local market every morning before work.';
    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 2 as const,
        style: 'literal' as const,
        level: 'hsk2' as const,
        blocks: [{ blockId: 'b0', text: paragraph }],
      },
    };

    const first = await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow });
    expect(first.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    if (first.ok && first.type === 'PROCESS_VIEWPORT') {
      expect(first.data.providerUsed).toBe('byok');
      const spans = first.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans).toHaveLength(2);

      const p0 = spans[0]!;
      expect(p0.matchedText).toBe('fresh coffee');
      expect(paragraph.slice(p0.start, p0.end)).toBe('fresh coffee');
      expect(p0.isPhrase).toBe(true);
      expect(p0.isDue).toBe(true);
      expect(p0.tokens?.[0]?.isKnown).toBe(true);
      expect(p0.tokens?.[1]?.isDue).toBe(true);

      const p1 = spans[1]!;
      expect(p1.matchedText).toBe('every morning');
      expect(paragraph.slice(p1.start, p1.end)).toBe('every morning');
      expect(p1.isPhrase).toBe(true);
      expect(p1.tokens?.every((t) => t.isLearningTarget)).toBe(true);
    }

    // Mark 每天 as known, then call again -> hits L1 cache with 0 fetch calls and updates token state
    await addKnownWord(db, { targetLang: 'zh', lemma: '每天', source: 'manual', addedAt: fixedNow });
    const second = await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow });
    expect(second.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    if (second.ok && second.type === 'PROCESS_VIEWPORT') {
      const spans = second.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans[1]?.tokens?.[0]?.isKnown).toBe(true);
      expect(spans[1]?.tokens?.[1]?.isLearningTarget).toBe(true);
    }

    db.close();
  });

  it('does not cache a block the phrase model left out, and asks for it again', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, { ...ownGeminiSettings('AIzaTestKey123456'), depth: 2 });
    const onlyB0 = JSON.stringify({
      results: [
        {
          blockId: 'b0',
          phrases: [
            {
              matchedText: 'fresh coffee',
              translated: '新鲜咖啡',
              reading: 'xīnxiān kāfēi',
              gloss: 'fresh coffee',
              tokens: [{ surface: '咖啡', lemma: '咖啡', reading: 'kāfēi', gloss: 'coffee' }],
            },
          ],
        },
      ],
    });
    const blockTexts = { b0: 'She buys fresh coffee every morning.', b1: 'The market opens at seven.' };
    const requestedBlockIds: string[][] = [];
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      requestedBlockIds.push(Object.entries(blockTexts).filter(([, text]) => body.includes(text)).map(([id]) => id));
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: onlyB0 }] } }] }),
        { status: 200 },
      );
    });
    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 2 as const,
        style: 'literal' as const,
        level: 'hsk2' as const,
        blocks: [
          { blockId: 'b0', text: blockTexts.b0 },
          { blockId: 'b1', text: blockTexts.b1 },
        ],
      },
    };

    const first = await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow });
    expect(first.ok && first.type === 'PROCESS_VIEWPORT' && first.data.blockResults[1]?.spanReplacements).toEqual([]);
    expect(await getL1CacheCount(db)).toBe(1);

    await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(requestedBlockIds).toEqual([['b0', 'b1'], ['b1']]);

    db.close();
  });

  it('Phrase mode in Free Cloud uses dictionary matching and never calls a generative model', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...INLAY_CLOUD_SETTINGS, depth: 2 });

    const fetchFn: typeof fetch = vi.fn(async () => new Response('{}', { status: 500 }));
    const res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 2,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She picked a crisp apple.' }],
        },
      },
      { db, storage, fetchFn },
    );

    expect(res.ok).toBe(true);
    expect(fetchFn).not.toHaveBeenCalled();
    if (res.ok && res.type === 'PROCESS_VIEWPORT') {
      const spans = res.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans.some((s) => s.lemma === '苹果' && s.isPhrase !== true)).toBe(true);
    }

    db.close();
  });

});
