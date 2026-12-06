import 'fake-indexeddb/auto';
import {
  fakeGeminiDecisions,
  handleInProcess,
  openTestDb,
  ownGeminiSettings,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import { getKnownWordsSet, upsertDueCard } from '../shared/db.js';
import { getCoreLexicon } from '../shared/presets.js';
import { saveSettings } from '../shared/settings.js';


describe('PROCESS_VIEWPORT: Word mode', () => {
  useFreshIndexedDb();

  it('answers Word mode from the dictionary, asks Gemini Decisions only about the ambiguous word, and serves the repeat visit from the cache', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...ownGeminiSettings('AIzaTestKey123456'), densityPercent: 25 });

    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          answers: { b0_s0: { type: 'choice', choice: 'finance', confidence: 0.95 } },
        }),
        { status: 200 },
      ),
    );

    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [
          {
            blockId: 'b0',
            text: 'She strolled into the bank and picked a crisp apple.',
          },
        ],
      },
    };

    const first = await handleInProcess(msg, { db, storage, fetchFn });
    expect(first.ok).toBe(true);
    if (first.ok && first.type === 'PROCESS_VIEWPORT') {
      expect(first.data.providerUsed).toBe('byok');
      const spans = first.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans.map((s) => s.lemma)).toEqual(['银行', '苹果']);
      expect(spans[0]?.usedAi).toBe(true);
      expect(spans[1]?.usedAi).toBe(false);
    }

    // Second request hits L1 cache with zero fetch calls
    const second = await handleInProcess(msg, { db, storage, fetchFn });
    expect(second.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    db.close();
  });

  it('serves a new density or confidence setting from the cache without another call, dropping low-confidence spans', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 25,
        confidenceThreshold: 0.7,
      });

    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          answers: { b0_s0: { type: 'choice', choice: 'finance', confidence: 0.82 } },
        }),
        { status: 200 },
      ),
    );

    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [
          {
            blockId: 'b0',
            text: 'She strolled into the bank and picked a crisp apple.',
          },
        ],
      },
    };

    // Cold call fetches WSD once and caches full resolved spans (0.82 bank + 1.0 apple)
    const first = await handleInProcess(msg, { db, storage, fetchFn });
    expect(first.ok).toBe(true);
    if (first.ok && first.type === 'PROCESS_VIEWPORT') {
      expect(first.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual([
        '银行',
        '苹果',
      ]);
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Raise confidenceThreshold to 0.90 and lower densityPercent -> 0 extra fetch calls, skips 0.82 bank
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 5,
        confidenceThreshold: 0.9,
      });

    const second = await handleInProcess(msg, { db, storage, fetchFn });
    expect(second.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    if (second.ok && second.type === 'PROCESS_VIEWPORT') {
      expect(second.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual(['苹果']);
    }

    db.close();
  });

  it('imported study words replace the matching text in Word mode, resolved with a yes/no decision', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 25,
      });

    const importRes = await handleInProcess(
      {
        type: 'IMPORT_VOCAB',
        payload: {
          format: 'csv',
          content: 'term,reading,gloss\n算法, suànfǎ, algorithm\n',
          targetLang: 'zh',
          importTarget: 'study',
        },
      },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(importRes.ok).toBe(true);
    if (importRes.ok && importRes.type === 'IMPORT_VOCAB') {
      expect(importRes.data.imported).toBe(1);
    }

    // Study-deck entries must NOT be marked known
    const knownSet = await getKnownWordsSet(db, 'zh');
    expect(knownSet.has('算法')).toBe(false);

    let capturedQuestions: Record<string, { type: string; instructions: string }> = {};
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      expect(String(url)).toContain('/decisions');
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        questions: Record<string, { type: string; instructions: string }>;
      };
      capturedQuestions = body.questions;
      const answers: Record<string, { type: 'noul'; noul: number; confidence: number }> = {};
      for (const spanId of Object.keys(body.questions)) {
        answers[spanId] = { type: 'noul', noul: 0.96, confidence: 0.96 };
      }
      return new Response(JSON.stringify({ answers }), { status: 200 });
    });

    const viewportRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'This new algorithm runs fast.' }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );

    expect(viewportRes.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const algoQuestion = Object.values(capturedQuestions).find((q) =>
      q.instructions.includes('"algorithm"'),
    );
    expect(algoQuestion?.type).toBe('noul');
    if (viewportRes.ok && viewportRes.type === 'PROCESS_VIEWPORT') {
      const spans = viewportRes.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        matchedText: 'algorithm',
        replacementText: '算法',
        lemma: '算法',
        reading: 'suànfǎ',
        gloss: 'algorithm',
        usedAi: true,
        isDue: true,
        confidence: 0.96,
      });
    }

    // SAVE_SENTENCE also upserts an initial due_card so bookmarked words appear in Depth 1
    const saveRes = await handleInProcess(
      {
        type: 'SAVE_SENTENCE',
        payload: {
          lemma: '量子',
          targetLang: 'zh',
          reading: 'liàngzǐ',
          gloss: 'quantum',
          sourceSentence: 'Quantum computing is advancing.',
          targetSentence: '量子计算正在进步。',
          pageHost: 'example.com',
        },
      },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(saveRes.ok).toBe(true);

    const quantumViewport = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'A quantum chip solves this.' }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(quantumViewport.ok).toBe(true);
    if (quantumViewport.ok && quantumViewport.type === 'PROCESS_VIEWPORT') {
      const spans = quantumViewport.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans.some((s) => s.lemma === '量子' && s.matchedText === 'quantum' && s.isDue)).toBe(
        true,
      );
    }

    db.close();
  });

  it('uses the native language for glosses and prompts, and keeps cache entries apart per native language', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        nativeLang: 'vi',
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 25,
      });

    // Depth 1: English webpage with nativeLang='vi' returns Vietnamese lexicon gloss and isolates cache from 'en'
    const depth1Msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [{ blockId: 'b0', text: 'She picked a crisp apple.' }],
      },
    };

    const viRes = await handleInProcess(depth1Msg, { db, storage, nowFn: () => fixedNow });
    expect(viRes.ok).toBe(true);
    if (viRes.ok && viRes.type === 'PROCESS_VIEWPORT') {
      const apple = viRes.data.blockResults[0]?.spanReplacements?.find((s) => s.lemma === '苹果');
      expect(apple?.gloss).toBe('quả táo');
    }

    await saveSettings({ nativeLang: 'en' }, storage);
    const enRes = await handleInProcess(depth1Msg, { db, storage, nowFn: () => fixedNow });
    expect(enRes.ok).toBe(true);
    if (enRes.ok && enRes.type === 'PROCESS_VIEWPORT') {
      const apple = enRes.data.blockResults[0]?.spanReplacements?.find((s) => s.lemma === '苹果');
      expect(apple?.gloss).toBe('apple');
    }

    // Depth 3: English webpage with nativeLang='vi' instructs prompt to output Vietnamese glosses
    await saveSettings({ nativeLang: 'vi' }, storage);
    let capturedPrompt = '';
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      if (String(url).includes('/decisions')) {
        return new Response(
          JSON.stringify({ answers: { b0_s0: { type: 'score', score: 4, confidence: 0.95 } } }),
          { status: 200 },
        );
      }
      capturedPrompt = String(init?.body ?? '');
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
                          translated: '她去银行。',
                          tokens: [
                            { surface: '她', lemma: '她', reading: 'tā', gloss: 'cô ấy' },
                            { surface: '去', lemma: '去', reading: 'qù', gloss: 'đi' },
                            { surface: '银行', lemma: '银行', reading: 'yínháng', gloss: 'ngân hàng' },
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
      );
    });

    const depth3Res = await handleInProcess(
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
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(depth3Res.ok).toBe(true);
    expect(capturedPrompt).toContain('Return ONLY JSON matching the schema: { results: [{ id, translated }] }.');
    expect(capturedPrompt).not.toContain('Every token');

    db.close();
  });

  it('with an HSK 3 preset still shows meaningful preset words when nothing better fits, prefers above-level words, and drops a word once it is marked known', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        level: 'hsk3',
        depth: 1,
        densityPercent: 25,
      });

    const presetRes = await handleInProcess(
      { type: 'APPLY_LEVEL_PRESET', payload: { targetLang: 'zh', level: 'hsk3' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(presetRes.ok).toBe(true);

    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ answers: {} }), { status: 200 }),
    );

    // Paragraph containing ONLY HSK 1-2 words (苹果 HSK1, 咖啡 HSK2, 时间 HSK2, 大 HSK1 glue):
    // Depth 1 must NOT go dead-blank; Tier-3 reinforcement picks meaningful words and skips glue '大'.
    const blockText = 'She has a big apple and hot coffee every morning with plenty of time.';
    const res1 = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'hsk3',
          blocks: [{ blockId: 'b0', text: blockText }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(res1.ok).toBe(true);
    if (res1.ok && res1.type === 'PROCESS_VIEWPORT') {
      const lemmas = (res1.data.blockResults[0]?.spanReplacements ?? []).map((s) => s.lemma);
      expect(lemmas.length).toBeGreaterThan(0);
      expect(lemmas).not.toContain('大');
      expect(lemmas.some((l) => l === '苹果' || l === '咖啡' || l === '时间')).toBe(true);
    }

    // Marking '苹果' known manually removes it immediately even on L1 cache hit
    const markRes = await handleInProcess(
      { type: 'MARK_KNOWN', payload: { targetLang: 'zh', lemma: '苹果' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(markRes.ok).toBe(true);

    const res2 = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'hsk3',
          blocks: [{ blockId: 'b0', text: blockText }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(res2.ok).toBe(true);
    if (res2.ok && res2.type === 'PROCESS_VIEWPORT') {
      const lemmas = (res2.data.blockResults[0]?.spanReplacements ?? []).map((s) => s.lemma);
      expect(lemmas).not.toContain('苹果');
      expect(lemmas.some((l) => l === '咖啡' || l === '时间')).toBe(true);
    }

    // Above-preset Tier-2 word ('法律' HSK4) beats Tier-3 preset words ('咖啡' HSK2) when density is tight
    await saveSettings({ densityPercent: 5 }, storage);
    const priorityRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'hsk3',
          blocks: [
            {
              blockId: 'b1',
              text: 'She sipped coffee while checking the law.',
            },
          ],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(priorityRes.ok).toBe(true);
    if (priorityRes.ok && priorityRes.type === 'PROCESS_VIEWPORT') {
      const lemmas = (priorityRes.data.blockResults[0]?.spanReplacements ?? []).map((s) => s.lemma);
      expect(lemmas).toEqual(['法律']);
    }

    db.close();
  });

  it('skips the paid call when free words fill the density budget, and does not cache that partial answer', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 10,
      });

    const { fetchFn } = fakeGeminiDecisions(() => ({ type: 'choice', choice: 'finance', confidence: 0.95 }));

    const blockText = 'She strolled toward the bank and picked a crisp apple.';

    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [{ blockId: 'b0', text: blockText }],
      },
    };

    // At 10% density (maxByDensity = 1), local monosemous 'apple' satisfies density -> 0 fetches!
    const gatedRes = await handleInProcess(msg, { db, storage, fetchFn });
    expect(gatedRes.ok).toBe(true);
    expect(fetchFn).not.toHaveBeenCalled();
    if (gatedRes.ok && gatedRes.type === 'PROCESS_VIEWPORT') {
      expect(gatedRes.data.providerUsed).toBe('local_only');
      expect(gatedRes.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual(['苹果']);
    }

    // Raise densityPercent to 25 -> gated block was NOT cached in L1, so WSD now runs cleanly!
    await saveSettings({ densityPercent: 25 }, storage);
    const raisedRes = await handleInProcess(msg, { db, storage, fetchFn });
    expect(raisedRes.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    if (raisedRes.ok && raisedRes.type === 'PROCESS_VIEWPORT') {
      expect(raisedRes.data.providerUsed).toBe('byok');
      expect(raisedRes.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual([
        '银行',
        '苹果',
      ]);
    }

    db.close();
  });

  it('always asks about a due ambiguous word and caps the ambiguous words sent per block (4 not due, 6 in all)', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 10,
      });

    // 1. Tier-1 Due ambiguous '银行' bypasses gate even though local '苹果' already meets maxByDensity=1
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const { fetchFn, requests } = fakeGeminiDecisions();

    const dueGateRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [
            {
              blockId: 'b_due',
              text: 'She strolled toward the bank and picked a crisp apple.',
            },
          ],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(dueGateRes.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(Object.keys(requests[0]?.questions ?? {})).toHaveLength(1);
    if (dueGateRes.ok && dueGateRes.type === 'PROCESS_VIEWPORT') {
      expect(dueGateRes.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual(['银行']);
    }

    // 2. Block with 10 ambiguous spans -> capped to <= 4 non-Due spans (and Tier-1 Due prioritized)
    await saveSettings({ densityPercent: 25 }, storage);
    const manyAmbiguousText =
      'The bright light shone near the old bank beside the quiet road where workers play near water and a wooden table in spring.';
    const manyRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b_many', text: manyAmbiguousText }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );
    expect(manyRes.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // 1 Tier-1 Due ('银行') + up to 4 non-Due <= 5 total (and total <= 6), strictly fewer than all 7
    const totalSent = Object.keys(requests[1]?.questions ?? {}).length;
    expect(totalSent).toBeGreaterThanOrEqual(2);
    expect(totalSent).toBeLessThanOrEqual(5);
    expect(requests[1]?.input).toContain(':bank⟧');

    db.close();
  });

  it('asks again about a due word the model left out instead of hiding it behind the cache', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, { ...ownGeminiSettings('AIzaTestKey123456'), densityPercent: 30 });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });
    let skipEveryQuestion = true;
    const { fetchFn } = fakeGeminiDecisions(() =>
      skipEveryQuestion ? undefined : { type: 'choice', choice: 'finance', confidence: 0.96 },
    );
    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [{ blockId: 'b0', text: 'She walked over to the bank after lunch.' }],
      },
    };
    const deps = { db, storage, fetchFn, nowFn: () => fixedNow };

    const first = await handleInProcess(msg, deps);
    const lemmas = (res: typeof first): string[] =>
      res.ok ? (res.data.blockResults[0]?.spanReplacements ?? []).map((s) => s.lemma) : [];
    expect(lemmas(first)).not.toContain('银行');

    skipEveryQuestion = false;
    const second = await handleInProcess(msg, deps);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(lemmas(second)).toContain('银行');
    db.close();
  });

  it('asks only about the due ambiguous word when free words already fill the budget', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 10,
      });

    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const { fetchFn, requests } = fakeGeminiDecisions();

    // 14 words at 10% -> maxByDensity = 1. Monosemous 'apple', 'coffee', 'laptop' already fill maxByDensity.
    // Non-Due ambiguous 'match' and 'train' MUST NOT be sent alongside Tier-1 Due 'bank'.
    const res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [
            {
              blockId: 'b_l1',
              text: 'She packed an apple, hot coffee, and a laptop near the bank, match, and train.',
            },
          ],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );

    expect(res.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(requests.flatMap((r) => Object.keys(r.questions))).toHaveLength(1);
    expect(requests[0]?.input).toContain(':bank⟧');
    expect(requests[0]?.input).not.toContain(':match⟧');
    expect(requests[0]?.input).not.toContain(':train⟧');

    db.close();
  });

  it('serves a trimmed block from the cache at the same density, and asks again when density rises or a cached word is marked known', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...ownGeminiSettings('AIzaTestKey123456'),
        densityPercent: 10,
      });

    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const { fetchFn } = fakeGeminiDecisions((_id, q) => ({
      type: 'choice',
      choice: q.choices?.[0] ?? 'finance',
      confidence: 0.96,
    }));

    const text =
      'She packed an apple and hot coffee near the quiet bank, small match, and fast train today.';
    const makeMsg = () => ({
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [{ blockId: 'b_h1', text }],
      },
    });

    // 1. First pass at 10% (maxByDensity=1): trimmed (only Due 'bank' sent; 'match'/'train' skipped)
    const first = await handleInProcess(makeMsg(), {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
    });
    expect(first.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 2. Reload at same density (10%) -> L1 cache hit (0 extra fetches)
    const reload = await handleInProcess(makeMsg(), {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
    });
    expect(reload.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 3. Raise densityPercent to 30% (17 words -> maxByDensity = 5 > cached 3 spans) -> re-runs WSD!
    await saveSettings({ densityPercent: 30 }, storage);
    const higherDensity = await handleInProcess(makeMsg(), {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
    });
    expect(higherDensity.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // 4. Fresh trimmed block at 15% (maxByDensity = 2): mark cached words Known -> re-runs WSD!
    const text2 =
      'He brought an apple and hot coffee beside the old bank, bright light, and fast train today.';
    const makeMsg2 = () => ({
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [{ blockId: 'b_h1_known', text: text2 }],
      },
    });

    await saveSettings({ densityPercent: 15 }, storage);
    const secondBlockFirst = await handleInProcess(makeMsg2(), {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
    });
    expect(secondBlockFirst.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(3);

    // Mark '苹果' and '咖啡' Known -> remaining cached span ('银行') has length 1 < maxByDensity (2) -> cache miss!
    const mark1 = await handleInProcess(
      { type: 'MARK_KNOWN', payload: { targetLang: 'zh', lemma: '苹果' } },
      { db, storage, nowFn: () => fixedNow },
    );
    const mark2 = await handleInProcess(
      { type: 'MARK_KNOWN', payload: { targetLang: 'zh', lemma: '咖啡' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(mark1.ok).toBe(true);
    expect(mark2.ok).toBe(true);

    const afterKnown = await handleInProcess(makeMsg2(), {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
    });
    expect(afterKnown.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(4);

    db.close();
  });

  it('serves a block with more ambiguous words than one call may ask about from the cache, until a word left out becomes due', async () => {
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    const hourMs = 60 * 60 * 1000;
    const text =
      'The bright light shone near the old bank beside the quiet road where workers play near water and a wooden table in spring.';
    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [{ blockId: 'b_capped', text }],
      },
    };
    const askedWordsOf = (input: string | undefined): Set<string> =>
      new Set(Array.from(input?.matchAll(/⟦[^:]+:([^⟧]+)⟧/g) ?? [], (m) => (m[1] ?? '').toLowerCase()));

    // Find an ambiguous word the per-block cap leaves out of the call.
    const probe = await openTestDb();
    await saveTestSettings(probe.storage, { ...ownGeminiSettings('AIzaTestKey123456'), densityPercent: 25 });
    const probeGemini = fakeGeminiDecisions();
    await handleInProcess(msg, { ...probe, fetchFn: probeGemini.fetchFn, nowFn: () => fixedNow });
    const askedInProbe = askedWordsOf(probeGemini.requests[0]?.input);
    probe.db.close();
    const leftOut = getCoreLexicon('zh').find(
      (entry) =>
        entry.isAmbiguous && entry.enTriggers.some((t) => text.includes(` ${t} `) && !askedInProbe.has(t)),
    );
    expect(leftOut).toBeDefined();

    // The learner studies that word, but it is not due for another hour.
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...ownGeminiSettings('AIzaTestKey123456'), densityPercent: 25 });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: leftOut?.lemma ?? '',
      reading: leftOut?.reading ?? '',
      gloss: leftOut?.glossEn ?? '',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow + hourMs)),
      source: 'local',
      updatedAt: fixedNow,
    });
    const { fetchFn, requests } = fakeGeminiDecisions((_id, q) => ({
      type: 'choice',
      choice: q.choices?.[0] ?? 'finance',
      confidence: 0.96,
    }));
    let nowMs = fixedNow;
    const deps = { db, storage, fetchFn, nowFn: () => nowMs };

    expect((await handleInProcess(msg, deps)).ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(leftOut?.enTriggers.some((t) => askedWordsOf(requests[0]?.input).has(t))).toBe(false);

    // Every reload plans the same words, all already answered: no new call.
    expect((await handleInProcess(msg, deps)).ok).toBe(true);
    expect((await handleInProcess(msg, deps)).ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Two hours later the left-out word is due, so it must now be asked about.
    nowMs = fixedNow + 2 * hourMs;
    expect((await handleInProcess(msg, deps)).ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(leftOut?.enTriggers.some((t) => askedWordsOf(requests[1]?.input).has(t))).toBe(true);

    db.close();
  });
});
