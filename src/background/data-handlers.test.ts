import 'fake-indexeddb/auto';
import {
  handleInProcess,
  openTestDb,
  saveTestSettings,
  useFreshIndexedDb
} from '../test-support/background-harness.js';
import { describe, expect, it } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import { addKnownWord, getDueCardByLemma, getKnownWordsSet, upsertDueCard } from '../shared/db.js';


describe('vocabulary, sentence and backup handlers', () => {
  useFreshIndexedDb();

  it('round-trips the data handlers: mark known, save, delete and restore a sentence, rate, level preset, import, backup, dashboard and cache clear', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      apiKeys: { gemini: 'AIzaSecretNeverExported', system_one: 'cf-SecretNeverExported' },
    });

    const presetRes = await handleInProcess(
      { type: 'APPLY_LEVEL_PRESET', payload: { targetLang: 'zh', level: 'hsk1' } },
      { db, storage },
    );
    expect(presetRes.ok).toBe(true);

    const markRes = await handleInProcess(
      { type: 'MARK_KNOWN', payload: { targetLang: 'zh', lemma: '咖啡' } },
      { db, storage },
    );
    expect(markRes.ok).toBe(true);

    const saveRes = await handleInProcess(
      {
        type: 'SAVE_SENTENCE' as const,
        payload: {
          targetLang: 'zh' as const,
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          sourceSentence: 'I went to the bank.',
          targetSentence: '我去了银行。',
          pageHost: 'example.com',
        },
      },
      { db, storage },
    );
    expect(saveRes.ok).toBe(true);
    const savedId = saveRes.ok ? saveRes.data.savedId : '';

    const delRes = await handleInProcess(
      { type: 'SOFT_DELETE_SENTENCE' as const, payload: { id: savedId } },
      { db, storage },
    );
    expect(delRes.ok).toBe(true);

    const restoreRes = await handleInProcess(
      { type: 'RESTORE_SENTENCE' as const, payload: { id: savedId } },
      { db, storage },
    );
    expect(restoreRes.ok).toBe(true);

    const rateRes = await handleInProcess(
      {
        type: 'RATE_DUE_WORD' as const,
        payload: {
          targetLang: 'zh' as const,
          lemma: '银行',
          rating: 'good' as const,
          reading: 'yínháng',
          gloss: 'bank',
        },
      },
      { db, storage },
    );
    expect(rateRes.ok).toBe(true);

    const importVocabRes = await handleInProcess(
      {
        type: 'IMPORT_VOCAB' as const,
        payload: { format: 'csv' as const, content: 'term\n护照\n行李\n', targetLang: 'zh' as const },
      },
      { db, storage },
    );
    expect(importVocabRes.ok).toBe(true);
    if (importVocabRes.ok) {
      expect(importVocabRes.data.imported).toBe(2);
    }

    const dashRes = await handleInProcess({ type: 'GET_DASHBOARD_STATE' as const }, { db, storage });
    expect(dashRes.ok).toBe(true);
    if (dashRes.ok) {
      expect(dashRes.data.settings.configuredKeys).toEqual(['gemini', 'system_one']);
      expect('apiKeys' in dashRes.data.settings).toBe(false);
      expect(JSON.stringify(dashRes.data.settings)).not.toContain('SecretNeverExported');
      expect(dashRes.data.savedCount).toBe(1);
      expect(dashRes.data.knownCount).toBeGreaterThan(40);
    }

    const exportRes = await handleInProcess({ type: 'EXPORT_BACKUP' as const }, { db, storage });
    expect(exportRes.ok).toBe(true);
    const json = exportRes.ok ? exportRes.data.json : '';
    expect(json).not.toContain('SecretNeverExported');

    const importBackupRes = await handleInProcess(
      { type: 'IMPORT_BACKUP', payload: { json } },
      { db, storage },
    );
    expect(importBackupRes.ok).toBe(true);

    const clearRes = await handleInProcess({ type: 'CLEAR_L1_CACHE' }, { db, storage });
    expect(clearRes.ok).toBe(true);

    db.close();
  });

  it('rating Easy marks the word known at once and rating Again removes it', async () => {
    const { db, storage } = await openTestDb();
    let nowMs = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, { translationProvider: 'gemini', densityPercent: 25 });

    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '苹果',
      reading: 'píngguǒ',
      gloss: 'apple',
      fsrsCard: createInitialFsrsCard(new Date(nowMs)),
      source: 'local',
      updatedAt: nowMs,
    });

    // Rate Easy -> adds 苹果 to known_words and schedules due card in the future
    const easyRes = await handleInProcess(
      {
        type: 'RATE_DUE_WORD',
        payload: { targetLang: 'zh', lemma: '苹果', rating: 'easy' },
      },
      { db, storage, nowFn: () => nowMs },
    );
    expect(easyRes.ok).toBe(true);
    let knownSet = await getKnownWordsSet(db, 'zh');
    expect(knownSet.has('苹果')).toBe(true);

    // Subsequent viewport skips 苹果 because it is now Known and not currently due
    const viewportAfterEasy = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She nibbled a crisp apple.' }],
        },
      },
      { db, storage, nowFn: () => nowMs },
    );
    expect(viewportAfterEasy.ok).toBe(true);
    if (viewportAfterEasy.ok && viewportAfterEasy.type === 'PROCESS_VIEWPORT') {
      expect(viewportAfterEasy.data.blockResults[0]?.spanReplacements).toEqual([]);
    }

    // Rate Again -> removes 苹果 from known_words so it becomes active again
    nowMs += 60_000;
    const againRes = await handleInProcess(
      {
        type: 'RATE_DUE_WORD',
        payload: { targetLang: 'zh', lemma: '苹果', rating: 'again' },
      },
      { db, storage, nowFn: () => nowMs },
    );
    expect(againRes.ok).toBe(true);
    knownSet = await getKnownWordsSet(db, 'zh');
    expect(knownSet.has('苹果')).toBe(false);

    const viewportAfterAgain = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She nibbled a crisp apple.' }],
        },
      },
      { db, storage, nowFn: () => nowMs },
    );
    expect(viewportAfterAgain.ok).toBe(true);
    if (viewportAfterAgain.ok && viewportAfterAgain.type === 'PROCESS_VIEWPORT') {
      expect(viewportAfterAgain.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual([
        '苹果',
      ]);
    }

    db.close();
  });

  it('lists vocabulary, adds a study word, and removes due cards and known words', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');

    await addKnownWord(db, { targetLang: 'zh', lemma: '的', source: 'preset', addedAt: fixedNow - 100 });
    await addKnownWord(db, { targetLang: 'zh', lemma: '咖啡', source: 'manual', addedAt: fixedNow });

    const addStudy = await handleInProcess(
      {
        type: 'ADD_STUDY_WORD',
        payload: { targetLang: 'zh', lemma: '算法', reading: 'suànfǎ', gloss: 'algorithm' },
      },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(addStudy.ok).toBe(true);
    if (addStudy.ok && addStudy.type === 'ADD_STUDY_WORD') {
      expect(addStudy.data.card.lemma).toBe('算法');
      expect(addStudy.data.dueCount).toBe(1);
    }

    await handleInProcess(
      {
        type: 'SAVE_SENTENCE',
        payload: {
          targetLang: 'zh',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          sourceSentence: 'Walk to the bank.',
          targetSentence: '走去银行。',
          pageHost: 'example.com',
        },
      },
      { db, storage, nowFn: () => fixedNow },
    );

    const studyList = await handleInProcess(
      { type: 'LIST_VOCAB_ITEMS', payload: { kind: 'study', targetLang: 'zh', query: 'algo' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(studyList.ok).toBe(true);
    if (studyList.ok && studyList.type === 'LIST_VOCAB_ITEMS' && studyList.data.kind === 'study') {
      expect(studyList.data.total).toBe(1);
      expect(studyList.data.dueNowCount).toBe(2);
      expect(studyList.data.items[0]?.lemma).toBe('算法');
    }

    const knownList = await handleInProcess(
      {
        type: 'LIST_VOCAB_ITEMS',
        payload: { kind: 'known', targetLang: 'zh', sourceFilter: 'user' },
      },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(knownList.ok).toBe(true);
    if (knownList.ok && knownList.type === 'LIST_VOCAB_ITEMS' && knownList.data.kind === 'known') {
      expect(knownList.data.userCount).toBe(1);
      expect(knownList.data.presetCount).toBe(1);
      expect(knownList.data.items.map((w) => w.lemma)).toEqual(['咖啡']);
    }

    const savedList = await handleInProcess(
      {
        type: 'LIST_VOCAB_ITEMS',
        payload: { kind: 'saved', targetLang: 'zh', query: 'example.com' },
      },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(savedList.ok).toBe(true);
    if (savedList.ok && savedList.type === 'LIST_VOCAB_ITEMS' && savedList.data.kind === 'saved') {
      expect(savedList.data.total).toBe(1);
      expect(savedList.data.items[0]?.lemma).toBe('银行');
    }

    const rmDue = await handleInProcess(
      { type: 'REMOVE_DUE_CARD', payload: { targetLang: 'zh', lemma: '算法' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(rmDue).toEqual({
      ok: true,
      type: 'REMOVE_DUE_CARD',
      data: { removed: true, dueCount: 1 },
    });

    const rmKnown = await handleInProcess(
      { type: 'REMOVE_KNOWN_WORD', payload: { targetLang: 'zh', lemma: '咖啡' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(rmKnown).toEqual({
      ok: true,
      type: 'REMOVE_KNOWN_WORD',
      data: { removed: true, knownCount: 1 },
    });

    db.close();
  });

  it('marking a study word known removes its due card in the same write, restoring undoes it, and the counts report study words and unfiltered totals', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');

    // Add 1 due-now card ('算法') and 1 future card ('法律')
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '算法',
      reading: 'suànfǎ',
      gloss: 'algorithm',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '法律',
      reading: 'fǎlǜ',
      gloss: 'law',
      fsrsCard: {
        ...createInitialFsrsCard(new Date(fixedNow)),
        due: '2026-12-10T00:00:00.000Z',
        reps: 1,
        state: 2,
      },
      source: 'local',
      updatedAt: fixedNow,
    });

    // GET_DASHBOARD_STATE returns dueCount=1 (due now) and studyCount=2 (total study deck)
    const dashBefore = await handleInProcess(
      { type: 'GET_DASHBOARD_STATE', payload: { targetLang: 'zh' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(dashBefore.ok).toBe(true);
    if (dashBefore.ok && dashBefore.type === 'GET_DASHBOARD_STATE') {
      expect(dashBefore.data.dueCount).toBe(1);
      expect(dashBefore.data.studyCount).toBe(2);
    }

    // Filtered LIST_VOCAB_ITEMS study returns unfilteredTotal=2 even when query matches 1
    const filteredStudy = await handleInProcess(
      { type: 'LIST_VOCAB_ITEMS', payload: { kind: 'study', targetLang: 'zh', query: 'law' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(filteredStudy.ok).toBe(true);
    if (
      filteredStudy.ok &&
      filteredStudy.type === 'LIST_VOCAB_ITEMS' &&
      filteredStudy.data.kind === 'study'
    ) {
      expect(filteredStudy.data.total).toBe(1);
      expect(filteredStudy.data.unfilteredTotal).toBe(2);
    }

    // MARK_KNOWN removes '算法' from due_cards atomically and returns removedDueCard
    const markRes = await handleInProcess(
      { type: 'MARK_KNOWN', payload: { targetLang: 'zh', lemma: '算法' } },
      { db, storage, nowFn: () => fixedNow },
    );
    expect(markRes.ok).toBe(true);
    if (markRes.ok && markRes.type === 'MARK_KNOWN') {
      expect(markRes.data.knownCount).toBe(1);
      expect(markRes.data.dueCount).toBe(0);
      expect(markRes.data.studyCount).toBe(1);
      expect(markRes.data.removedDueCard?.lemma).toBe('算法');

      // RESTORE_STUDY_CARD undoes MARK_KNOWN cleanly
      const undoRes = await handleInProcess(
        {
          type: 'RESTORE_STUDY_CARD',
          payload: {
            card: markRes.data.removedDueCard!,
            removeManualKnown: true,
          },
        },
        { db, storage, nowFn: () => fixedNow },
      );
      expect(undoRes.ok).toBe(true);
      if (undoRes.ok && undoRes.type === 'RESTORE_STUDY_CARD') {
        expect(undoRes.data.knownCount).toBe(0);
        expect(undoRes.data.dueCount).toBe(1);
        expect(undoRes.data.studyCount).toBe(2);
      }
    }

    db.close();
  });

  it('keeps a rating that commits between reading and writing a re-added study word', async () => {
    const { db, storage } = await openTestDb();
    const nowMs = Date.parse('2026-11-28T10:00:00.000Z');
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: createInitialFsrsCard(new Date(nowMs)),
      source: 'local',
      updatedAt: nowMs,
    });
    const rate = () =>
      handleInProcess(
        { type: 'RATE_DUE_WORD', payload: { targetLang: 'zh', lemma: '银行', rating: 'good' } },
        { db, storage, nowFn: () => nowMs },
      );
    // The first due-card read outside a transaction lets a rating commit before it returns: exactly
    // the window a read-then-write upsert leaves open.
    let ratingDone: Promise<unknown> | undefined;
    const racingDb = new Proxy(db, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop);
        if (prop !== 'get' || typeof value !== 'function') {
          return typeof value === 'function' ? value.bind(target) : value;
        }
        return async (...args: Parameters<typeof db.get>) => {
          const row = await target.get(...args);
          if (args[0] === 'due_cards' && ratingDone === undefined) {
            ratingDone = rate();
            await ratingDone;
          }
          return row;
        };
      },
    });

    const added = await handleInProcess(
      {
        type: 'ADD_STUDY_WORD',
        payload: { targetLang: 'zh', lemma: '银行', reading: 'yínháng', gloss: 'bank (finance)' },
      },
      { db: racingDb, storage, nowFn: () => nowMs },
    );

    expect(added.ok).toBe(true);
    expect(ratingDone).toBeDefined();
    expect(await ratingDone).toMatchObject({ ok: true });
    const stored = await getDueCardByLemma(db, 'zh', '银行');
    expect(stored?.fsrsCard.reps).toBe(1);
    expect(stored?.gloss).toBe('bank (finance)');
    db.close();
  });
});
