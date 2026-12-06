import 'fake-indexeddb/auto';
import {
  INLAY_CLOUD_SETTINGS,
  handleInProcess,
  openTestDb,
  ownGeminiSettings,
  ownLlmSettings,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import { addKnownWord, upsertDueCard } from '../shared/db.js';
import type { ExtensionResponse } from '../shared/types.js';
import type { MessageOf } from './handlers/context.js';


describe('PROCESS_VIEWPORT: Sentence and Paragraph modes', () => {
  useFreshIndexedDb();

  it('keeps cached blocks rendering when a Sentence batch fails with 503 or 429', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownGeminiSettings('AIzaTestKey123456'),
      densityPercent: 20,
    });

    const okFetch: typeof fetch = vi.fn(async (url) => {
      if (String(url).includes('/decisions')) {
        return new Response(
          JSON.stringify({ answers: { b0_s0: { type: 'score', score: 4, confidence: 0.95 } } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      results: [
                        {
                          id: 'b0_s0',
                          translated: '她去了银行。',
                          tokens: [{ surface: '银行', lemma: '银行', reading: 'yínháng', gloss: 'bank' }],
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
      );
    });

    // Warm L1 cache for block A
    const warmRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: 'She went to the downtown bank earlier today.' }],
        },
      },
      { db, storage, fetchFn: okFetch },
    );
    expect(warmRes.ok).toBe(true);

    // Next batch includes cached block A + uncached block B while provider returns 429
    const rateLimitedFetch: typeof fetch = vi.fn(async () =>
      new Response('rate limited', {
        status: 429,
        headers: { 'Retry-After': '30' },
      }),
    );

    const mixedRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [
            { blockId: 'b0', text: 'She went to the downtown bank earlier today.' },
            { blockId: 'b1', text: 'Another uncached sentence about buying fresh apples.' },
          ],
        },
      },
      { db, storage, fetchFn: rateLimitedFetch, sleepFn: async () => {} },
    );

    expect(mixedRes.ok).toBe(true);
    if (mixedRes.ok && mixedRes.type === 'PROCESS_VIEWPORT') {
      expect(mixedRes.data.blockResults[0]?.error).toBeUndefined();
      expect(mixedRes.data.blockResults[0]?.sentenceTransforms).toHaveLength(1);
      expect(mixedRes.data.blockResults[0]?.sentenceTransforms?.[0]?.targetSentence).toBe(
        '她去了银行。',
      );
      expect(mixedRes.data.blockResults[1]?.error?.code).toBe('rate_limited');
    }

    db.close();
  });

  it('does not cache a Sentence block whose translation left a selected sentence out', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownLlmSettings('openrouter', 'sk-test-omit', 'google/gemini-2.5-flash'),
      densityPercent: 20,
    });
    const translation = (id: string) => ({
      id,
      translated: `译文${id}。`,
      tokens: [{ surface: '译文', lemma: '译文', reading: 'yìwén', gloss: 'translation' }],
    });
    let omitMiddle = true;
    const fetchFn = vi.fn<typeof fetch>(async () => {
      const ids = omitMiddle ? ['b0_s0', 'b0_s2'] : ['b0_s0', 'b0_s1', 'b0_s2'];
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ results: ids.map(translation) }) } }],
        }),
        { status: 200 },
      );
    });
    const viewport: MessageOf<'PROCESS_VIEWPORT'> = {
      type: 'PROCESS_VIEWPORT',
      payload: {
        pageLang: 'en',
        targetLang: 'zh',
        depth: 3,
        style: 'simplify',
        level: 'hsk2',
        blocks: [
          {
            blockId: 'b0',
            text: 'She went to the downtown bank earlier today. The weather was warm and sunny all afternoon. We bought fresh apples at the corner market.',
          },
        ],
      },
    };
    const sentenceIds = (res: ExtensionResponse<'PROCESS_VIEWPORT'>) =>
      res.ok ? res.data.blockResults[0]?.sentenceTransforms?.map((t) => t.sentenceId) : undefined;

    const partial = await handleInProcess(viewport, { db, storage, fetchFn });
    expect(sentenceIds(partial)).toEqual(['b0_s0', 'b0_s2']);

    omitMiddle = false;
    const retried = await handleInProcess(viewport, { db, storage, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(sentenceIds(retried)).toEqual(['b0_s0', 'b0_s1', 'b0_s2']);

    const cached = await handleInProcess(viewport, { db, storage, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(sentenceIds(cached)).toEqual(['b0_s0', 'b0_s1', 'b0_s2']);

    db.close();
  });

  it('caches a block the model scored entirely not worth translating, so it is not triaged again', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...ownGeminiSettings('AIzaTestKey123456') });
    const fetchFn = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toContain('/decisions');
      return new Response(
        JSON.stringify({
          answers: {
            nav_s0: { type: 'score', score: 0, confidence: 0.99 },
            nav_s1: { type: 'score', score: 1, confidence: 0.9 },
          },
        }),
        { status: 200 },
      );
    });
    const viewport: MessageOf<'PROCESS_VIEWPORT'> = {
      type: 'PROCESS_VIEWPORT',
      payload: {
        pageLang: 'en',
        targetLang: 'zh',
        depth: 3,
        style: 'literal',
        level: 'hsk2',
        blocks: [{ blockId: 'nav', text: 'Home and About us. Sign in to your account now.' }],
      },
    };

    const first = await handleInProcess(viewport, { db, storage, fetchFn });
    const second = await handleInProcess(viewport, { db, storage, fetchFn });

    for (const res of [first, second]) {
      expect(res.ok && res.data.blockResults[0]).toMatchObject({ sentenceTransforms: [] });
      expect(res.ok && res.data.blockResults[0]?.error).toBeUndefined();
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);
    db.close();
  });

  it('refuses Sentence immersion in Free Cloud mode as forbidden', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...INLAY_CLOUD_SETTINGS });

    const res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: 'She visited the downtown bank earlier this morning.' }],
        },
      },
      { db, storage },
    );

    // Per block, so blocks already translated and cached still render.
    if (!res.ok || res.type !== 'PROCESS_VIEWPORT') throw new Error('expected a viewport result');
    expect(res.data.blockResults[0]?.error?.code).toBe('forbidden');
    db.close();
  });

  it('Literal Sentence mode hides sentences with 4+ unknown words but keeps i+1 and due ones; Simplify and Paragraph keep all', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
      ...ownLlmSettings('openrouter', 'sk-test-i1', 'google/gemini-2.5-flash'),
      densityPercent: 25,
    });

    await addKnownWord(db, { targetLang: 'zh', lemma: '她', source: 'manual', addedAt: fixedNow });
    await addKnownWord(db, { targetLang: 'zh', lemma: '去', source: 'manual', addedAt: fixedNow });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '护照',
      reading: 'hùzhào',
      gloss: 'passport',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  results: [
                    {
                      id: 'b0_s0',
                      translated: '她去银行。',
                      tokens: [
                        { surface: '她', lemma: '她', reading: 'tā', gloss: 'she' },
                        { surface: '去', lemma: '去', reading: 'qù', gloss: 'go' },
                        { surface: '银行', lemma: '银行', reading: 'yínháng', gloss: 'bank' },
                      ],
                    },
                    {
                      id: 'b0_s1',
                      translated: '医生检查行李航班关税签证。',
                      tokens: [
                        { surface: '医生', lemma: '医生', reading: 'yīshēng', gloss: 'doctor' },
                        { surface: '检查', lemma: '检查', reading: 'jiǎnchá', gloss: 'inspect' },
                        { surface: '行李', lemma: '行李', reading: 'xíngli', gloss: 'luggage' },
                        { surface: '航班', lemma: '航班', reading: 'hángbān', gloss: 'flight' },
                        { surface: '签证', lemma: '签证', reading: 'qiānzhèng', gloss: 'visa' },
                      ],
                    },
                    {
                      id: 'b0_s2',
                      translated: '护照非常重要必须随身携带。',
                      tokens: [
                        { surface: '护照', lemma: '护照', reading: 'hùzhào', gloss: 'passport' },
                        { surface: '非常', lemma: '非常', reading: 'fēicháng', gloss: 'very' },
                        { surface: '重要', lemma: '重要', reading: 'zhòngyào', gloss: 'important' },
                        { surface: '必须', lemma: '必须', reading: 'bìxū', gloss: 'must' },
                        { surface: '携带', lemma: '携带', reading: 'xiédài', gloss: 'carry' },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const textBlock =
      'She went to the downtown bank earlier today. The doctor inspected luggage and flight visa rules. Carrying a passport is very important when traveling.';

    // 1. Literal + Depth 3: keeps b0_s0 (1 unknown) and b0_s2 (Due word), drops b0_s1 (5 unknowns)
    const literalRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: textBlock }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(literalRes.ok).toBe(true);
    if (literalRes.ok && literalRes.type === 'PROCESS_VIEWPORT') {
      const ids = literalRes.data.blockResults[0]?.sentenceTransforms?.map((s) => s.sentenceId);
      expect(ids).toEqual(['b0_s0', 'b0_s2']);
    }

    // 2. Learn words from b0_s1 and hit L1 cache -> dynamic re-evaluation now lets b0_s1 pass with 0 extra fetch calls
    await addKnownWord(db, { targetLang: 'zh', lemma: '医生', source: 'manual', addedAt: fixedNow });
    await addKnownWord(db, { targetLang: 'zh', lemma: '检查', source: 'manual', addedAt: fixedNow });
    await addKnownWord(db, { targetLang: 'zh', lemma: '行李', source: 'manual', addedAt: fixedNow });

    const cachedRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: textBlock }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(cachedRes.ok).toBe(true);
    if (cachedRes.ok && cachedRes.type === 'PROCESS_VIEWPORT') {
      const ids = cachedRes.data.blockResults[0]?.sentenceTransforms?.map((s) => s.sentenceId);
      expect(ids).toEqual(['b0_s0', 'b0_s1', 'b0_s2']);
    }

    // 3. Simplify + Depth 3 and Depth 4 keep all translated sentences without strict filtering
    await addKnownWord(db, { targetLang: 'zh', lemma: '签证', source: 'manual', addedAt: fixedNow });
    const simplifyRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'simplify',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: textBlock }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(simplifyRes.ok).toBe(true);
    if (simplifyRes.ok && simplifyRes.type === 'PROCESS_VIEWPORT') {
      expect(simplifyRes.data.blockResults[0]?.sentenceTransforms).toHaveLength(3);
    }

    const depth4Res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 4,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: textBlock }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(depth4Res.ok).toBe(true);
    if (depth4Res.ok && depth4Res.type === 'PROCESS_VIEWPORT') {
      expect(depth4Res.data.blockResults[0]?.sentenceTransforms).toHaveLength(3);
    }

    db.close();
  });

  it('tokenizes translation-only responses locally and scales Depth 3 and Depth 4 results with densityPercent', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
      ...ownLlmSettings('openrouter', 'sk-test-density', 'google/gemini-2.5-flash'),
      densityPercent: 20,
    });

    const sixBlocks = Array.from({ length: 6 }, (_, idx) => ({
      blockId: `b${idx}`,
      text: `Paragraph ${idx} has a first sentence about going to the bank. Paragraph ${idx} also has a second sentence about buying coffee.`,
    }));

    const fetchFn: typeof fetch = vi.fn(async (_url, init) => {
      const bodyStr = String(init?.body ?? '');
      const results: Array<{ id: string; translated: string }> = [];
      for (let b = 0; b < 6; b += 1) {
        for (let s = 0; s < 2; s += 1) {
          const id = `b${b}_s${s}`;
          if (bodyStr.includes(`[${id}]`)) {
            results.push({ id, translated: '她在银行买了咖啡。' });
          }
        }
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results }) } }] }),
        { status: 200 },
      );
    });

    // 1. Depth 3 at 20% density translates all 12 sentences and tokenizes them locally
    const fullSentenceRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'simplify',
          level: 'hsk2',
          blocks: sixBlocks,
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(fullSentenceRes.ok).toBe(true);
    if (fullSentenceRes.ok && fullSentenceRes.type === 'PROCESS_VIEWPORT') {
      const totalShown = fullSentenceRes.data.blockResults.reduce(
        (sum, r) => sum + (r.sentenceTransforms?.length ?? 0),
        0,
      );
      expect(totalShown).toBe(12);
      const firstTokens = fullSentenceRes.data.blockResults[0]?.sentenceTransforms?.[0]?.tokens ?? [];
      expect(firstTokens.some((t) => t.surface === '银行' && t.reading === 'yínháng')).toBe(true);
    }

    // 2. Drop density to 2% -> serves from cache (0 extra fetches) and trims down to 1 sentence
    const callsBeforeDrop = vi.mocked(fetchFn).mock.calls.length;
    await saveTestSettings(storage, {
      ...ownLlmSettings('openrouter', 'sk-test-density', 'google/gemini-2.5-flash'),
      densityPercent: 2,
    });
    const lowSentenceRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'simplify',
          level: 'hsk2',
          blocks: sixBlocks,
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(fetchFn).toHaveBeenCalledTimes(callsBeforeDrop);
    expect(lowSentenceRes.ok).toBe(true);
    if (lowSentenceRes.ok && lowSentenceRes.type === 'PROCESS_VIEWPORT') {
      const totalShown = lowSentenceRes.data.blockResults.reduce(
        (sum, r) => sum + (r.sentenceTransforms?.length ?? 0),
        0,
      );
      expect(totalShown).toBe(1);
    }

    // 3. Depth 4 (Paragraph) at 2% translates only 1 of 6 blocks; raising to 20% translates all 6
    const lowParaRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 4,
          style: 'literal',
          level: 'hsk2',
          blocks: sixBlocks,
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(lowParaRes.ok).toBe(true);
    if (lowParaRes.ok && lowParaRes.type === 'PROCESS_VIEWPORT') {
      const activeBlocks = lowParaRes.data.blockResults.filter(
        (r) => (r.sentenceTransforms?.length ?? 0) > 0,
      );
      expect(activeBlocks).toHaveLength(1);
    }

    await saveTestSettings(storage, {
      ...ownLlmSettings('openrouter', 'sk-test-density', 'google/gemini-2.5-flash'),
      densityPercent: 20,
    });
    const fullParaRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 4,
          style: 'literal',
          level: 'hsk2',
          blocks: sixBlocks,
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(fullParaRes.ok).toBe(true);
    if (fullParaRes.ok && fullParaRes.type === 'PROCESS_VIEWPORT') {
      const activeBlocks = fullParaRes.data.blockResults.filter(
        (r) => (r.sentenceTransforms?.length ?? 0) > 0,
      );
      expect(activeBlocks).toHaveLength(6);
    }

    db.close();
  });

});
