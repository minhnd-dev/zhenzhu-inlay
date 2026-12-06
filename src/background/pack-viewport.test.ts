import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import { addKnownWord, upsertDueCard } from '../shared/db.js';
import { InlayInvariantError } from '../shared/errors.js';
import { createPackLoader } from '../shared/pack-loader.js';
import {
  fakeGeminiDecisions,
  handleInProcess,
  openTestDb,
  ownGeminiSettings,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { createLocalPackFetch } from '../test-support/local-pack-fetch.mjs';

describe('PROCESS_VIEWPORT with v2 en <-> ja packs', () => {
  useFreshIndexedDb();

  function makeLocalLoader() {
    const loader = createPackLoader({
      getUrl: (relPath) => relPath,
      fetchImpl: createLocalPackFetch(),
    });
    return loader.load.bind(loader);
  }

  it('resolves local-safe words without AI, runs Learner Filter per sense, attaches per-sense due FSRS cards, and merges non-JLPT personal cards', async () => {
    const fixedNow = Date.parse('2026-12-02T10:00:00.000Z');
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownGeminiSettings('AIzaTestKey123456'),
      targetLang: 'ja',
      densityPercent: 30,
    });

    // Learner knows 安全 explicitly, has 金庫 due (sense #1 of "safe"), plus non-JLPT personal card
    await addKnownWord(db, { targetLang: 'ja', lemma: '安全', source: 'manual', addedAt: fixedNow });
    await upsertDueCard(db, {
      targetLang: 'ja',
      lemma: '金庫',
      reading: 'きんこ',
      gloss: 'safe; vault',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow - 10_000)),
      source: 'local',
      updatedAt: fixedNow,
    });
    await upsertDueCard(db, {
      targetLang: 'ja',
      lemma: '量子ビット',
      reading: 'りょうしびっと',
      gloss: 'qubit',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow - 5_000)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const loadPacks = makeLocalLoader();
    const { fetchFn, requests } = fakeGeminiDecisions((_id, q) => {
      if (q.type === 'noul') {
        return { type: 'noul', noul: 0.96, confidence: 0.96 };
      }
      const choice = q.instructions?.includes(':safe⟧') ? 's1' : 's0';
      return { type: 'choice', choice, confidence: 0.96 };
    });

    const res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'ja',
          depth: 1,
          style: 'literal',
          level: 'jlpt_n5',
          blocks: [
            {
              blockId: 'b_mix',
              text: 'At this airport right now, these tourism programs thrive beside the safe without any qubit.',
            },
          ],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow, loadPacks },
    );

    expect(res.ok).toBe(true);
    if (!res.ok || res.type !== 'PROCESS_VIEWPORT') throw new Error('Expected PROCESS_VIEWPORT response');
    const spans = res.data.blockResults[0]?.spanReplacements ?? [];

    // airport is local-safe without AI
    const airport = spans.find((s) => s.matchedText.toLowerCase() === 'airport');
    expect(airport).toMatchObject({ usedAi: false, lemma: '空港' });

    // tourism adapts to N5 learner band (旅行)
    const tourism = spans.find((s) => s.matchedText.toLowerCase() === 'tourism');
    expect(tourism).toMatchObject({ lemma: '旅行' });

    // safe picks 金庫 with due FSRS card metadata
    const safe = spans.find((s) => s.matchedText.toLowerCase() === 'safe');
    expect(safe).toMatchObject({ lemma: '金庫', replacementText: '金庫', isDue: true, usedAi: true });
    expect(safe?.fsrsCard).toBeDefined();

    // Non-JLPT personal card merges & resolves via WSD
    const qubit = spans.find((s) => s.matchedText.toLowerCase() === 'qubit');
    expect(qubit).toMatchObject({ lemma: '量子ビット', isDue: true, usedAi: true });

    // Repeat request serves cleanly from v4 L1 cache with zero additional WSD fetch calls
    const cachedRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'ja',
          depth: 1,
          style: 'literal',
          level: 'jlpt_n5',
          blocks: [
            {
              blockId: 'b_mix',
              text: 'At this airport right now, these tourism programs thrive beside the safe without any qubit.',
            },
          ],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow, loadPacks },
    );
    expect(cachedRes.ok).toBe(true);
    expect(requests).toHaveLength(1);
    db.close();
  });

  it('invalidates L1 reuse via wordDecisionKey when 安全 becomes known while 金庫 stays due', async () => {
    const fixedNow = Date.parse('2026-12-02T10:00:00.000Z');
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownGeminiSettings('AIzaTestKey123456'),
      targetLang: 'ja',
      densityPercent: 30,
    });
    await upsertDueCard(db, {
      targetLang: 'ja',
      lemma: '金庫',
      reading: 'きんこ',
      gloss: 'vault',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow - 10_000)),
      source: 'local',
      updatedAt: fixedNow,
    });

    const loadPacks = makeLocalLoader();
    const { fetchFn, requests } = fakeGeminiDecisions((_id, q) => ({
      type: 'choice',
      choice: q.choices?.[0] ?? 's0',
      confidence: 0.95,
    }));

    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'ja' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'jlpt_n4' as const,
        blocks: [{ blockId: 'b_safe', text: 'Keep cash inside the safe tonight.' }],
      },
    };

    expect((await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow, loadPacks })).ok).toBe(true);
    expect(requests).toHaveLength(1);

    // User marks 安全 known (via explicit manual action); 金庫 stays due on "safe".
    await handleInProcess(
      { type: 'MARK_KNOWN', payload: { targetLang: 'ja', lemma: '安全' } },
      { db, storage, nowFn: () => fixedNow },
    );

    // wordDecisionKey changed from "...:安全,金庫" -> "...:金庫", forcing clean re-evaluation.
    expect((await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow, loadPacks })).ok).toBe(true);
    expect(requests).toHaveLength(2);
    db.close();
  });

  it('degrades to personal cards when pack loading returns null and keeps local-safe spans on WSD 503 without caching partial block', async () => {
    const fixedNow = Date.parse('2026-12-02T10:00:00.000Z');
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownGeminiSettings('AIzaTestKey123456'),
      targetLang: 'ja',
      densityPercent: 30,
    });
    await upsertDueCard(db, {
      targetLang: 'ja',
      lemma: '暗号',
      reading: 'あんごう',
      gloss: 'cipher',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow - 5_000)),
      source: 'local',
      updatedAt: fixedNow,
    });

    // 1. Null pack fallback still renders personal card
    const fallbackWsd = fakeGeminiDecisions((_id, q) =>
      q.type === 'noul'
        ? { type: 'noul', noul: 0.95, confidence: 0.95 }
        : { type: 'choice', choice: q.choices?.[0] ?? 'personal_match', confidence: 0.95 },
    );
    const nullPackRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'ja',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b_fallback', text: 'Send a cipher note.' }],
        },
      },
      {
        db,
        storage,
        fetchFn: fallbackWsd.fetchFn,
        nowFn: () => fixedNow,
        loadPacks: async () => null,
      },
    );
    expect(nullPackRes.ok).toBe(true);
    if (nullPackRes.ok && nullPackRes.type === 'PROCESS_VIEWPORT') {
      expect(nullPackRes.data.blockResults[0]?.spanReplacements?.some((s) => s.lemma === '暗号')).toBe(true);
    }

    // 2. WSD 503 outage still renders local-safe "airport" and does NOT write partial block to L1 cache
    const loadPacks = makeLocalLoader();
    let failWsd = true;
    const flakyFetch: typeof fetch = vi.fn(async () => {
      if (failWsd) {
        return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 });
      }
      return new Response(
        JSON.stringify({ answers: { b_outage_s0: { type: 'choice', choice: 's0', confidence: 0.95 } } }),
        { status: 200 },
      );
    });
    const outageMsg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'ja' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'jlpt_n5' as const,
        blocks: [{ blockId: 'b_outage', text: 'Please wait quietly near the safe room inside the busy international airport terminal today.' }],
      },
    };

    const outageRes = await handleInProcess(outageMsg, {
      db,
      storage,
      fetchFn: flakyFetch,
      sleepFn: async () => undefined,
      nowFn: () => fixedNow,
      loadPacks,
    });
    expect(outageRes.ok).toBe(true);
    if (outageRes.ok && outageRes.type === 'PROCESS_VIEWPORT') {
      const spans = outageRes.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans.some((s) => s.lemma === '空港' && !s.usedAi)).toBe(true);
      expect(outageRes.data.blockResults[0]?.error).toBeDefined();
    }

    // Next attempt retries WSD rather than serving an incomplete partial L1 entry
    failWsd = false;
    const callsAfterOutage = (flakyFetch as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(callsAfterOutage).toBeGreaterThanOrEqual(1);
    const recovered = await handleInProcess(outageMsg, {
      db,
      storage,
      fetchFn: flakyFetch,
      sleepFn: async () => undefined,
      nowFn: () => fixedNow,
      loadPacks,
    });
    expect(recovered.ok).toBe(true);
    expect(flakyFetch).toHaveBeenCalledTimes(callsAfterOutage + 1);
    db.close();
  });

  it('surfaces InlayInvariantError as an internal response error', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...ownGeminiSettings('AIzaTestKey123456'), targetLang: 'ja' });

    const res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'ja',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b_inv', text: 'Hello world' }],
        },
      },
      {
        db,
        storage,
        loadPacks: async () => {
          throw new InlayInvariantError('Pack targetId out of core bounds');
        },
      },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('internal');
    }
    db.close();
  });

  it('re-resolves local-safe spans dynamically on L1 cache hits when a known word is unmarked', async () => {
    const fixedNow = Date.parse('2026-12-02T10:00:00.000Z');
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownGeminiSettings('AIzaTestKey123456'),
      targetLang: 'ja',
      densityPercent: 30,
    });

    // Visit 1: 空港 is explicitly known -> excluded before caching; block has 0 ambiguous misses.
    await addKnownWord(db, { targetLang: 'ja', lemma: '空港', source: 'manual', addedAt: fixedNow });
    const loadPacks = makeLocalLoader();
    const { fetchFn, requests } = fakeGeminiDecisions(() => ({
      type: 'choice',
      choice: 's0',
      confidence: 0.95,
    }));

    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'ja' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'jlpt_n5' as const,
        blocks: [{ blockId: 'b_local', text: 'Wait near that airport today.' }],
      },
    };

    const visit1 = await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow, loadPacks });
    expect(visit1.ok).toBe(true);
    if (visit1.ok && visit1.type === 'PROCESS_VIEWPORT') {
      const spans1 = visit1.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans1.some((s) => s.lemma === '空港')).toBe(false);
    }
    const callsAfterVisit1 = requests.length;

    // User unmarks 空港; Visit 2 hits L1 cache and re-resolves 空港 locally with zero new WSD calls.
    await handleInProcess(
      { type: 'REMOVE_KNOWN_WORD', payload: { targetLang: 'ja', lemma: '空港' } },
      { db, storage, nowFn: () => fixedNow },
    );

    const visit2 = await handleInProcess(msg, { db, storage, fetchFn, nowFn: () => fixedNow, loadPacks });
    expect(visit2.ok).toBe(true);
    if (visit2.ok && visit2.type === 'PROCESS_VIEWPORT') {
      const spans2 = visit2.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans2.some((s) => s.lemma === '空港' && !s.usedAi)).toBe(true);
    }
    expect(requests).toHaveLength(callsAfterVisit1);
    db.close();
  });
});
