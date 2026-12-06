import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { z } from 'zod';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PRE_MIGRATION_BACKUP_KEY,
  PreMigrationSnapshotSchema,
  addKnownWord,
  exportUserBackupJson,
  getDueCards,
  getExplicitKnownWordsSet,
  getKnownWordsSet,
  getL1Cache,
  getL1CacheCount,
  getL1CacheValue,
  getPendingSyncItems,
  importKnownAndDueAtomic,
  importUserBackupJson,
  listKnownWords,
  listSavedSentences,
  listStudyCards,
  markWordKnownAtomic,
  openInlayDb,
  putL1Cache,
  querySavedSentences,
  rateDueCardAtomic,
  removeDueCard,
  removeKnownWord,
  replacePresetKnownWords,
  restoreSavedSentence,
  restoreStudyCardAtomic,
  saveSentenceIdempotent,
  softDeleteSavedSentence,
  upsertDueCard,
  type InlayDB,
  type RateDueCardInput,
} from './db.js';
import { InlayError, InlayInvariantError } from './errors.js';
import { DEFAULT_SETTINGS, type StorageAreaLike } from './settings.js';
import type { SerializedFsrsCard, Settings } from './types.js';
import { makeMemoryStorage } from '../test-support/memory-storage.js';

function lemmasOf(rows: readonly unknown[] | undefined): string[] {
  return z.array(z.object({ lemma: z.string() }).loose()).parse(rows).map((w) => w.lemma);
}

function makeSampleCard(overrides: Partial<SerializedFsrsCard> = {}): SerializedFsrsCard {
  return {
    due: '2026-12-01T00:00:00.000Z',
    stability: 2.5,
    difficulty: 5.1,
    elapsed_days: 1,
    scheduled_days: 3,
    learning_steps: 0,
    reps: 1,
    lapses: 0,
    state: 2,
    last_review: '2026-11-28T00:00:00.000Z',
    ...overrides,
  };
}

/** A view of `db` whose transactions reject every write to one store, like a full disk would. */
function withFailingWrites(db: InlayDB, failingStore: 'sync_queue' | 'known_words'): InlayDB {
  const original = db.transaction.bind(db);
  const failingTransaction = (...args: Parameters<InlayDB['transaction']>) => {
    const tx = original(...args);
    return new Proxy(tx, {
      get(target, prop) {
        if (prop === 'objectStore') {
          return (name: Parameters<typeof target.objectStore>[0]) => {
            const store = target.objectStore(name);
            if (name !== failingStore) return store;
            return new Proxy(store, {
              get(storeTarget, storeProp) {
                if (storeProp === 'put') {
                  return () => Promise.reject(new DOMException('quota exceeded', 'QuotaExceededError'));
                }
                const value: unknown = Reflect.get(storeTarget, storeProp);
                return typeof value === 'function' ? value.bind(storeTarget) : value;
              },
            });
          };
        }
        const value: unknown = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'transaction') return failingTransaction;
      const value: unknown = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('db repository', () => {
  let dbCounter = 0;

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  async function createTestDb(storage?: StorageAreaLike): Promise<{ db: InlayDB; dbName: string }> {
    dbCounter += 1;
    const dbName = `inlay_test_db_${dbCounter}`;
    const db = await openInlayDb({ dbName, storage });
    return { db, dbName };
  }

  it('writes and reads known words and enforces pair assertions on invalid/empty lemmas', async () => {
    const { db } = await createTestDb();
    await addKnownWord(db, { targetLang: 'zh', lemma: ' 银行 ', source: 'manual' });
    await addKnownWord(db, { targetLang: 'ja', lemma: '食べる', source: 'preset' });

    const zhSet = await getKnownWordsSet(db, 'zh');
    expect(zhSet.has('银行')).toBe(true);
    expect(zhSet.has('食べる')).toBe(false);

    await expect(
      addKnownWord(db, { targetLang: 'zh', lemma: '   ', source: 'manual' }),
    ).rejects.toThrow(InlayInvariantError);

    // Corrupt a record directly in IDB to verify read-side pair assertion catches it
    await db.put('known_words', {
      key: 'zh:wrong_key',
      targetLang: 'zh',
      lemma: '苹果',
      source: 'manual',
      addedAt: Date.now(),
    });
    await expect(getKnownWordsSet(db, 'zh')).rejects.toThrow(InlayInvariantError);

    db.close();
  });

  it('stores Spanish and English known words lowercased, and still matches rows saved with capitals', async () => {
    const { db } = await createTestDb();
    await markWordKnownAtomic(db, { targetLang: 'es', lemma: 'Hola', source: 'manual' });
    await addKnownWord(db, { targetLang: 'zh', lemma: 'ABC', source: 'manual' });
    // A row saved before lowercasing (or restored from an old backup) keeps its capital.
    await db.put('known_words', {
      key: 'es:Casa',
      targetLang: 'es',
      lemma: 'Casa',
      source: 'manual',
      addedAt: Date.now(),
    });

    expect(await db.get('known_words', 'es:hola')).toBeDefined();
    expect(await db.get('known_words', 'es:Hola')).toBeUndefined();
    expect([...(await getKnownWordsSet(db, 'es'))].sort()).toEqual(['casa', 'hola']);
    // Only Spanish and English fold case; other scripts keep the lemma as written.
    expect((await getKnownWordsSet(db, 'zh')).has('ABC')).toBe(true);

    await removeKnownWord(db, 'es', 'Casa');
    expect([...(await getKnownWordsSet(db, 'es'))]).toEqual(['hola']);

    db.close();
  });

  it('enforces monotonic reps and valid UTC due timestamps on FSRS due_cards', async () => {
    const { db } = await createTestDb();
    await upsertDueCard(db, {
      targetLang: 'ja',
      lemma: '食べる',
      reading: 'たべる',
      gloss: 'to eat',
      fsrsCard: makeSampleCard({ reps: 3 }),
      source: 'local',
    });

    // Regressing reps must throw InlayInvariantError
    await expect(
      upsertDueCard(db, {
        targetLang: 'ja',
        lemma: '食べる',
        reading: 'たべる',
        gloss: 'to eat',
        fsrsCard: makeSampleCard({ reps: 2 }),
        source: 'local',
      }),
    ).rejects.toThrow(InlayInvariantError);

    // Non-UTC due timestamp must throw InlayInvariantError
    await expect(
      upsertDueCard(db, {
        targetLang: 'ja',
        lemma: '見る',
        reading: 'みる',
        gloss: 'to see',
        fsrsCard: makeSampleCard({ due: 'not-a-date' }),
        source: 'local',
      }),
    ).rejects.toThrow(InlayInvariantError);

    const dueList = await getDueCards(db, 'ja', Date.parse('2026-12-02T00:00:00.000Z'));
    expect(dueList).toHaveLength(1);
    expect(dueList[0]?.lemma).toBe('食べる');
    db.close();
  });

  it('saves sentences idempotently and supports soft delete + undo restore', async () => {
    const { db } = await createTestDb();

    const first = await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      sourceSentence: 'I walked to the bank today.',
      targetSentence: '我今天走去了银行。',
      pageHost: 'example.com',
      enqueueAnki: true,
    });
    expect(first.created).toBe(true);
    expect(first.queuedSync).toBe(true);

    // Duplicate save with identical sentence (different whitespace) must not create a second row
    const duplicate = await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      sourceSentence: '  I walked   to the bank today. ',
      targetSentence: '我今天走去了银行。',
      pageHost: 'example.com',
      enqueueAnki: true,
    });
    expect(duplicate.created).toBe(false);
    expect(duplicate.queuedSync).toBe(false);
    expect(duplicate.entry.id).toBe(first.entry.id);

    const active = await listSavedSentences(db, { targetLang: 'zh' });
    expect(active).toHaveLength(1);
    const pending = await getPendingSyncItems(db, Date.now() + 1000);
    expect(pending).toHaveLength(1);

    // Soft delete hides from active list, restore brings it back
    expect(await softDeleteSavedSentence(db, first.entry.id)).toBe(true);
    expect(await listSavedSentences(db, { targetLang: 'zh' })).toHaveLength(0);

    expect(await restoreSavedSentence(db, first.entry.id)).toBe(true);
    expect(await listSavedSentences(db, { targetLang: 'zh' })).toHaveLength(1);

    db.close();
  });

  it('fault-injection: QuotaExceededError on putL1Cache evicts oldest 50% and preserves user data', async () => {
    const { db } = await createTestDb();

    // Seed user data that must remain untouched
    await addKnownWord(db, { targetLang: 'zh', lemma: '苹果', source: 'manual' });
    await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '苹果',
      reading: 'píngguǒ',
      gloss: 'apple',
      sourceSentence: 'I ate an apple.',
      targetSentence: '我吃了一个苹果。',
      pageHost: 'news.ycombinator.com',
    });

    // Seed 6 cache entries with increasing timestamps
    for (let i = 1; i <= 6; i += 1) {
      await putL1Cache(
        db,
        { cacheKey: `k${i}`, kind: 'wsd', value: { idx: i } },
        1_000 + i * 100,
      );
    }
    expect(await getL1CacheCount(db)).toBe(6);

    // Inject a QuotaExceededError on the next l1_cache put, then allow retry to succeed
    const originalPut = db.put.bind(db);
    let injected = false;
    (db as unknown as { put: typeof db.put }).put = async function patchedPut(
      storeName: Parameters<typeof db.put>[0],
      value: Parameters<typeof db.put>[1],
      key?: Parameters<typeof db.put>[2],
    ) {
      if (storeName === 'l1_cache' && !injected) {
        injected = true;
        throw new DOMException('Simulated browser storage quota exceeded', 'QuotaExceededError');
      }
      return originalPut(storeName as never, value as never, key as never);
    } as typeof db.put;

    await putL1Cache(db, { cacheKey: 'k7', kind: 'wsd', value: { idx: 7 } }, 2_000);
    expect(injected).toBe(true);

    // Oldest 50% (3 of 6: k1, k2, k3) evicted, remaining k4, k5, k6 + new k7 = 4 entries
    expect(await getL1CacheCount(db)).toBe(4);
    expect(await getL1Cache(db, 'k1', 2_100)).toBeNull();
    expect(await getL1Cache(db, 'k2', 2_100)).toBeNull();
    expect(await getL1Cache(db, 'k3', 2_100)).toBeNull();
    expect(await getL1Cache(db, 'k4', 2_100)).not.toBeNull();
    expect(await getL1Cache(db, 'k7', 2_100)).not.toBeNull();

    // User learning data must be completely preserved
    const known = await getKnownWordsSet(db, 'zh');
    expect(known.has('苹果')).toBe(true);
    const saved = await listSavedSentences(db, { targetLang: 'zh' });
    expect(saved).toHaveLength(1);

    db.close();
  });

  it('snapshots user stores to pre_migration_backup before schema upgrade', async () => {
    const storage = makeMemoryStorage();
    const dbName = 'inlay_migration_test';
    const v1 = await openInlayDb({ dbName, version: 1, storage });
    await addKnownWord(v1, { targetLang: 'zh', lemma: '咖啡', source: 'manual' });
    v1.close();

    const capturedAtMs = Date.parse('2026-11-28T09:30:00Z');
    const v2 = await openInlayDb({ dbName, version: 2, storage, nowFn: () => capturedAtMs });
    v2.close();

    const snap = PreMigrationSnapshotSchema.parse(storage.data[PRE_MIGRATION_BACKUP_KEY]);
    expect(snap.migratedFromVersion).toBe(1);
    expect(snap.migratedToVersion).toBe(2);
    expect(snap.capturedAt).toBe('2026-11-28T09:30:00.000Z');
    expect(lemmasOf(snap.knownWords)).toEqual(['咖啡']);
    expect(snap.dueCards).toEqual([]);
    expect(snap.savedSentences).toEqual([]);
  });

  it('regression: snapshot storage that resolves on a later task does not break the upgrade', async () => {
    // chrome.storage resolves after an IPC round trip (a macrotask), unlike the in-memory fake.
    const inner = makeMemoryStorage();
    const slowStorage: StorageAreaLike = {
      get: (keys) => inner.get(keys),
      set: (items) =>
        new Promise<void>((resolve, reject) => {
          setTimeout(() => {
            inner.set(items).then(resolve, reject);
          }, 0);
        }),
    };
    const dbName = 'inlay_migration_slow_storage';
    // An older schema that only had known_words, so the upgrade must create stores after the
    // snapshot. Writing the snapshot inside `upgrade` made exactly this step throw in Chrome.
    const v1 = await openDB(dbName, 1, {
      upgrade(db) {
        db.createObjectStore('known_words', { keyPath: 'key' }).createIndex('by_lang', 'targetLang');
      },
    });
    await v1.put('known_words', {
      key: 'ja:時間',
      targetLang: 'ja',
      lemma: '時間',
      source: 'manual',
      addedAt: 1,
    });
    v1.close();

    const v2 = await openInlayDb({ dbName, version: 2, storage: slowStorage });
    expect(v2.version).toBe(2);
    expect([...v2.objectStoreNames].sort()).toEqual(
      ['dict_packs', 'due_cards', 'known_words', 'l1_cache', 'saved_sentences', 'sync_queue'].sort(),
    );
    expect((await v2.getAll('known_words')).map((w) => w.lemma)).toEqual(['時間']);
    v2.close();

    const snap = PreMigrationSnapshotSchema.parse(inner.data[PRE_MIGRATION_BACKUP_KEY]);
    expect(lemmasOf(snap.knownWords)).toEqual(['時間']);
    // Stores the old schema never had are left out rather than written as empty.
    expect(snap.dueCards).toBeUndefined();
  });

  it('fault injection: a failed snapshot write aborts the upgrade and leaves data at the old version', async () => {
    const dbName = 'inlay_migration_failed_backup';
    const okStorage = makeMemoryStorage();
    const v1 = await openInlayDb({ dbName, version: 1, storage: okStorage });
    await addKnownWord(v1, { targetLang: 'zh', lemma: '咖啡', source: 'manual' });
    v1.close();

    const fullStorage: StorageAreaLike = {
      get: (keys) => okStorage.get(keys),
      set: () => Promise.reject(new Error('QUOTA_BYTES quota exceeded')),
    };
    const err = await openInlayDb({ dbName, version: 2, storage: fullStorage }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InlayError);
    expect((err as InlayError).code).toBe('unavailable');

    const still = await openInlayDb({ dbName, version: 1, storage: okStorage });
    expect(still.version).toBe(1);
    expect((await still.getAll('known_words')).map((w) => w.lemma)).toEqual(['咖啡']);
    still.close();
  });

  it('a fresh install skips the snapshot', async () => {
    const storage = makeMemoryStorage();
    const db = await openInlayDb({ dbName: 'inlay_fresh_install_test', version: 1, storage });
    db.close();
    expect(storage.data[PRE_MIGRATION_BACKUP_KEY]).toBeUndefined();
  });

  it('exports backup without apiKey (with Zhenzhu fields) and roundtrips cleanly', async () => {
    const { db: db1 } = await createTestDb();
    await addKnownWord(db1, { targetLang: 'zh', lemma: '时间', source: 'manual' });
    await upsertDueCard(db1, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: makeSampleCard({ reps: 2 }),
      source: 'local',
    });
    await saveSentenceIdempotent(db1, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      sourceSentence: 'Go to the bank.',
      targetSentence: '去银行。',
      pageHost: 'example.org',
    });

    const settingsWithSecret: Settings = {
      ...DEFAULT_SETTINGS,
      apiKeys: {
        ...DEFAULT_SETTINGS.apiKeys,
        gemini: 'AIzaSySecretDoNotExport123456',
        system_one: 'cfDecisionDoNotExport789',
      },
      targetLang: 'zh',
      level: 'hsk3',
    };

    const json = await exportUserBackupJson(db1, settingsWithSecret);
    expect(json).not.toContain('AIzaSySecretDoNotExport123456');
    expect(json).not.toContain('cfDecisionDoNotExport789');
    expect(json).not.toContain('"apiKeys"');

    const parsed = JSON.parse(json) as {
      zhenzhuCards: Array<{
        term: string;
        reading: string;
        meaning: string;
        sentence: string;
        targetLang: string;
      }>;
    };
    expect(parsed.zhenzhuCards).toEqual([
      expect.objectContaining({
        term: '银行',
        reading: 'yínháng',
        meaning: 'bank',
        sentence: '去银行。',
        targetLang: 'zh',
      }),
    ]);

    // Import into a brand new database
    const { db: db2 } = await createTestDb();
    const imported = await importUserBackupJson(db2, json);
    expect(imported.knownCount).toBe(1);
    expect(imported.dueCount).toBe(1);
    expect(imported.savedCount).toBe(1);

    const known2 = await getKnownWordsSet(db2, 'zh');
    expect(known2.has('时间')).toBe(true);

    // Malformed import fails cleanly without touching db2
    await expect(importUserBackupJson(db2, '{"version":999}')).rejects.toThrow(InlayError);
    expect((await getKnownWordsSet(db2, 'zh')).has('时间')).toBe(true);

    db1.close();
    db2.close();
  });

  it('counts a lemma listed twice in one import once, keeping the later row', async () => {
    const { db } = await createTestDb();
    const row = (gloss: string, reps: number) => ({
      targetLang: 'zh' as const,
      lemma: '银行',
      merge: () => ({ reading: 'yínháng', gloss, fsrsCard: makeSampleCard({ reps }), source: 'zhenzhu' as const }),
    });

    const result = await importKnownAndDueAtomic(db, [], [row('bank', 1), row('bank (finance)', 2)]);

    expect(result).toEqual({ knownImported: 0, dueImported: 1, totalImported: 1 });
    const due = await getDueCards(db, 'zh', Infinity);
    expect(due.map((d) => [d.lemma, d.gloss, d.fsrsCard.reps])).toEqual([['银行', 'bank (finance)', 2]]);
    db.close();
  });

  it('fault injection: importKnownAndDueAtomic rolls back cleanly when due card validation fails mid-import', async () => {
    const { db } = await createTestDb();
    await addKnownWord(db, { targetLang: 'zh', lemma: '原有词', source: 'manual' });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: makeSampleCard({ reps: 4 }),
      source: 'zhenzhu',
    });

    // Regressing reps on '银行' must fail and leave '新词' uncommitted
    await expect(
      importKnownAndDueAtomic(
        db,
        [{ targetLang: 'zh', lemma: '新词', source: 'zhenzhu' }],
        [
          {
            targetLang: 'zh',
            lemma: '苹果',
            merge: () => ({
              reading: 'píngguǒ',
              gloss: 'apple',
              fsrsCard: makeSampleCard({ reps: 1 }),
              source: 'zhenzhu',
            }),
          },
          {
            targetLang: 'zh',
            lemma: '银行',
            merge: () => ({
              reading: 'yínháng',
              gloss: 'bank',
              fsrsCard: makeSampleCard({ reps: 2 }), // invalid regression (< 4)
              source: 'zhenzhu',
            }),
          },
        ],
      ),
    ).rejects.toThrow(InlayInvariantError);

    const known = await getKnownWordsSet(db, 'zh');
    expect(known.has('原有词')).toBe(true);
    expect(known.has('新词')).toBe(false);

    const due = await getDueCards(db, 'zh', Infinity);
    expect(due.map((d) => d.lemma)).toEqual(['银行']);
    expect(due[0]?.fsrsCard.reps).toBe(4);

    db.close();
  });

  it('replacePresetKnownWords downgrades HSK 5 -> HSK 1 cleanly while preserving manual/anki/zhenzhu words and getExplicitKnownWordsSet excludes presets', async () => {
    const { db } = await createTestDb();

    await addKnownWord(db, { targetLang: 'zh', lemma: '苹果', source: 'manual', addedAt: 100 });
    await addKnownWord(db, { targetLang: 'zh', lemma: '护照', source: 'anki', addedAt: 100 });
    await addKnownWord(db, { targetLang: 'ja', lemma: '食べる', source: 'preset', addedAt: 100 });

    // Apply HSK 5-like preset (including overlap with manual '苹果')
    const insertedHsk5 = await replacePresetKnownWords(
      db,
      'zh',
      [' 苹果 ', '苹果', '', '   ', '银行', '咖啡', '法律', '经济'],
      200,
    );
    // '苹果' is preserved as manual so 4 preset entries inserted
    expect(insertedHsk5).toBe(4);
    expect((await db.get('known_words', 'zh:苹果'))?.source).toBe('manual');

    // Explicit known set must exclude 'preset' words
    const explicitBefore = await getExplicitKnownWordsSet(db, 'zh');
    expect([...explicitBefore].sort()).toEqual(['护照', '苹果']);

    // Downgrade HSK 5 -> HSK 1: removes 银行/咖啡/法律/经济 while keeping manual '苹果' and anki '护照' + ja preset '食べる'
    const insertedHsk1 = await replacePresetKnownWords(db, 'zh', ['苹果', '朋友', '书'], 300);
    expect(insertedHsk1).toBe(2);

    const allZh = await getKnownWordsSet(db, 'zh');
    expect([...allZh].sort()).toEqual(['书', '护照', '朋友', '苹果']);
    expect((await db.get('known_words', 'zh:苹果'))?.source).toBe('manual');
    expect((await db.get('known_words', 'zh:护照'))?.source).toBe('anki');
    expect((await db.get('known_words', 'zh:银行'))).toBeUndefined();
    expect((await db.get('known_words', 'ja:食べる'))?.source).toBe('preset');

    const explicitAfter = await getExplicitKnownWordsSet(db, 'zh');
    expect([...explicitAfter].sort()).toEqual(['护照', '苹果']);

    db.close();
  });

  it('lists known words, study cards, saved sentences with filtering/pagination and removes due cards', async () => {
    const { db } = await createTestDb();

    await addKnownWord(db, { targetLang: 'zh', lemma: '的', source: 'preset', addedAt: 100 });
    await addKnownWord(db, { targetLang: 'zh', lemma: '银行', source: 'manual', addedAt: 300 });
    await addKnownWord(db, { targetLang: 'zh', lemma: '咖啡', source: 'anki', addedAt: 200 });
    await addKnownWord(db, { targetLang: 'ja', lemma: '食べる', source: 'manual', addedAt: 400 });

    const allKnown = await listKnownWords(db, { targetLang: 'zh', limit: 2, offset: 0 });
    expect(allKnown.userCount).toBe(2);
    expect(allKnown.presetCount).toBe(1);
    expect(allKnown.total).toBe(3);
    expect(allKnown.hasMore).toBe(true);
    expect(allKnown.items.map((w) => w.lemma)).toEqual(['银行', '咖啡']);

    const page2 = await listKnownWords(db, { targetLang: 'zh', limit: 2, offset: 2 });
    expect(page2.hasMore).toBe(false);
    expect(page2.items.map((w) => w.lemma)).toEqual(['的']);

    const userOnly = await listKnownWords(db, {
      targetLang: 'zh',
      sourceFilter: 'user',
      query: '咖',
    });
    expect(userOnly.total).toBe(1);
    expect(userOnly.items.map((w) => w.lemma)).toEqual(['咖啡']);

    const presetOnly = await listKnownWords(db, { targetLang: 'zh', sourceFilter: 'preset' });
    expect(presetOnly.items.map((w) => w.lemma)).toEqual(['的']);

    const nowMs = Date.parse('2026-11-29T00:00:00.000Z');
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '苹果',
      reading: 'píngguǒ',
      gloss: 'apple fruit',
      fsrsCard: makeSampleCard({ due: '2026-11-28T00:00:00.000Z' }),
      source: 'local',
    });
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '法律',
      reading: 'fǎlǜ',
      gloss: 'law',
      fsrsCard: makeSampleCard({ due: '2026-12-05T00:00:00.000Z' }),
      source: 'local',
    });

    const studyAll = await listStudyCards(db, { targetLang: 'zh', nowMs });
    expect(studyAll.dueNowCount).toBe(1);
    expect(studyAll.total).toBe(2);
    expect(studyAll.unfilteredTotal).toBe(2);
    expect(studyAll.items.map((c) => c.lemma)).toEqual(['苹果', '法律']);

    const studySearch = await listStudyCards(db, { targetLang: 'zh', query: 'FRUIT', nowMs });
    expect(studySearch.total).toBe(1);
    expect(studySearch.unfilteredTotal).toBe(2);
    expect(studySearch.items.map((c) => c.lemma)).toEqual(['苹果']);

    expect(await removeDueCard(db, 'zh', '苹果')).toBe(true);
    expect(await removeDueCard(db, 'zh', '苹果')).toBe(false);

    const s1 = await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '法律',
      reading: 'fǎlǜ',
      gloss: 'law',
      sourceSentence: 'Check the new law.',
      targetSentence: '查看新法律。',
      pageHost: 'news.ycombinator.com',
      createdAt: 100,
    });
    await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '咖啡',
      reading: 'kāfēi',
      gloss: 'coffee',
      sourceSentence: 'Drink hot coffee.',
      targetSentence: '喝热咖啡。',
      pageHost: 'example.org',
      createdAt: 200,
    });
    await softDeleteSavedSentence(db, s1.entry.id, 300);

    const savedQuery = await querySavedSentences(db, { targetLang: 'zh', query: 'example.org' });
    expect(savedQuery.total).toBe(1);
    expect(savedQuery.items[0]?.lemma).toBe('咖啡');

    db.close();
  });

  it('H3: markWordKnownAtomic removes matching due_card atomically and restoreStudyCardAtomic restores it cleanly', async () => {
    const { db } = await createTestDb();
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: makeSampleCard({ reps: 3 }),
      source: 'local',
    });

    const marked = await markWordKnownAtomic(db, {
      targetLang: 'zh',
      lemma: '银行',
      source: 'manual',
      addedAt: 1000,
    });
    expect(marked.entry.key).toBe('zh:银行');
    expect(marked.removedDueCard?.lemma).toBe('银行');
    expect(await db.get('due_cards', 'zh:银行')).toBeUndefined();
    expect((await getKnownWordsSet(db, 'zh')).has('银行')).toBe(true);

    // Undo: restore study card and remove manual known_words row
    await restoreStudyCardAtomic(db, marked.removedDueCard!, { removeManualKnown: true });
    expect(await db.get('due_cards', 'zh:银行')).toBeDefined();
    expect((await getKnownWordsSet(db, 'zh')).has('银行')).toBe(false);

    // Preset known word is NOT deleted when removeManualKnown: true
    await addKnownWord(db, { targetLang: 'zh', lemma: '苹果', source: 'preset', addedAt: 1000 });
    const appleCard = await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '苹果',
      reading: 'píngguǒ',
      gloss: 'apple',
      fsrsCard: makeSampleCard({ reps: 1 }),
      source: 'local',
    });
    await restoreStudyCardAtomic(db, appleCard, { removeManualKnown: true });
    expect((await db.get('known_words', 'zh:苹果'))?.source).toBe('preset');

    db.close();
  });

  it('H4: importUserBackupJson rejects malformed records operationally (InlayError) and preserves higher-reps local FSRS cards', async () => {
    const { db } = await createTestDb();
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: makeSampleCard({ reps: 5 }),
      source: 'local',
    });

    const validExport = await exportUserBackupJson(db, {
      ...DEFAULT_SETTINGS,
      cloudBaseUrl: 'http://localhost:8080',
    });
    expect(validExport).not.toContain('http://localhost:8080');

    // Older backup with lower reps=2 and legacy chrome_ai must NOT throw InlayInvariantError or downgrade reps=5
    const olderBackupObj = JSON.parse(validExport) as {
      settings: Record<string, unknown>;
      dueCards: Array<Record<string, unknown> & { fsrsCard: Record<string, unknown> }>;
    };
    // A backup from before settings v2, from the chrome_ai era.
    delete olderBackupObj.settings.settingsVersion;
    delete olderBackupObj.settings.wordSenseProvider;
    delete olderBackupObj.settings.translationProvider;
    olderBackupObj.settings.providerMode = 'chrome_ai';
    olderBackupObj.dueCards[0]!.fsrsCard.reps = 2;

    const merged = await importUserBackupJson(db, JSON.stringify(olderBackupObj));
    expect(merged.settings.wordSenseProvider).toBe('inlay_cloud');
    expect(merged.settings.translationProvider).toBe('inlay_cloud');
    const cardAfter = await db.get('due_cards', 'zh:银行');
    expect(cardAfter?.fsrsCard.reps).toBe(5);

    // Malformed record (mismatched key / untrimmed lemma / mismatched dueAt) must throw InlayError('invalid_request'), NOT InlayInvariantError
    const badKeyBackup = JSON.parse(validExport) as {
      knownWords: Array<Record<string, unknown>>;
    };
    badKeyBackup.knownWords = [
      {
        key: 'zh:wrong',
        targetLang: 'zh',
        lemma: '苹果',
        source: 'manual',
        addedAt: 1000,
      },
    ];
    await expect(importUserBackupJson(db, JSON.stringify(badKeyBackup))).rejects.toMatchObject({
      name: 'InlayError',
      code: 'invalid_request',
    });

    const badDueAtBackup = JSON.parse(validExport) as {
      dueCards: Array<Record<string, unknown>>;
    };
    badDueAtBackup.dueCards[0]!.dueAt = 12345;
    await expect(importUserBackupJson(db, JSON.stringify(badDueAtBackup))).rejects.toMatchObject({
      name: 'InlayError',
      code: 'invalid_request',
    });

    db.close();
  });
  it('getL1CacheValue drops an entry that no longer matches its schema and reports a miss', async () => {
    const { db } = await createTestDb();
    const schema = z.object({ complete: z.boolean() });
    await putL1Cache(db, { cacheKey: 'good', kind: 'wsd', value: { complete: true } }, 1_000);
    await putL1Cache(db, { cacheKey: 'stale', kind: 'wsd', value: [{ shape: 'from an older release' }] }, 1_000);

    expect(await getL1CacheValue(db, 'good', schema, 2_000)).toEqual({ complete: true });
    expect(await getL1CacheValue(db, 'stale', schema, 2_000)).toBeNull();
    expect(await getL1Cache(db, 'stale', 2_000)).toBeNull();
    expect(await getL1CacheValue(db, 'missing', schema, 2_000)).toBeNull();
    db.close();
  });

  describe('rateDueCardAtomic', () => {
    const NOW = Date.parse('2026-11-29T00:00:00.000Z');

    function bumpReps(existing: SerializedFsrsCard | undefined): SerializedFsrsCard {
      return makeSampleCard({ reps: (existing?.reps ?? 0) + 1 });
    }

    function rating(overrides: Partial<RateDueCardInput> = {}): RateDueCardInput {
      return {
        targetLang: 'zh',
        lemma: '银行',
        rating: 'good',
        schedule: bumpReps,
        queueAnkiAnswer: true,
        nowMs: NOW,
        ...overrides,
      };
    }

    async function seedLinkedCard(db: InlayDB): Promise<void> {
      await upsertDueCard(db, {
        targetLang: 'zh',
        lemma: '银行',
        reading: 'yínháng',
        gloss: 'bank',
        fsrsCard: makeSampleCard({ reps: 3 }),
        source: 'anki',
        ankiCardId: 42,
      });
    }

    it.each([
      ['easy', true],
      ['again', false],
      ['good', true],
    ] as const)('a %s rating leaves the word known=%s', async (rated, knownAfter) => {
      const { db } = await createTestDb();
      await seedLinkedCard(db);
      // 'good' must not touch an existing Known row; 'again' must remove it.
      await addKnownWord(db, { targetLang: 'zh', lemma: '银行', source: 'manual' });

      const { updatedCard, queuedSyncItemId } = await rateDueCardAtomic(db, rating({ rating: rated }));

      expect(updatedCard.fsrsCard.reps).toBe(4);
      expect(updatedCard.reading).toBe('yínháng');
      expect((await getKnownWordsSet(db, 'zh')).has('银行')).toBe(knownAfter);
      expect(queuedSyncItemId).toMatch(new RegExp(`^anki_answer:zh:银行:${NOW}:`));
      const queued = await getPendingSyncItems(db, NOW);
      expect(queued.map((item) => item.payload)).toEqual([{ ankiCardId: 42, rating: rated }]);
      db.close();
    });

    it('queues nothing for a card without an Anki link or with Anki turned off', async () => {
      const { db } = await createTestDb();
      const unlinked = await rateDueCardAtomic(db, rating({ lemma: '新词' }));
      expect(unlinked.updatedCard.source).toBe('local');
      expect(unlinked.queuedSyncItemId).toBeUndefined();

      await seedLinkedCard(db);
      const ankiOff = await rateDueCardAtomic(db, rating({ queueAnkiAnswer: false }));
      expect(ankiOff.queuedSyncItemId).toBeUndefined();
      expect(await getPendingSyncItems(db, NOW)).toEqual([]);
      db.close();
    });

    it('fault injection: a failed Anki queue write rolls back the card and the Known change', async () => {
      const { db } = await createTestDb();
      await seedLinkedCard(db);
      await expect(
        rateDueCardAtomic(withFailingWrites(db, 'sync_queue'), rating({ rating: 'easy' })),
      ).rejects.toThrow('quota');

      const [card] = await getDueCards(db, 'zh', Infinity);
      expect(card?.fsrsCard.reps).toBe(3);
      expect((await getKnownWordsSet(db, 'zh')).has('银行')).toBe(false);
      db.close();
    });

    it('fault injection: a failed Known write on Easy rolls back the card and queues nothing', async () => {
      const { db } = await createTestDb();
      await seedLinkedCard(db);
      await expect(
        rateDueCardAtomic(withFailingWrites(db, 'known_words'), rating({ rating: 'easy' })),
      ).rejects.toThrow('quota');

      const [card] = await getDueCards(db, 'zh', Infinity);
      expect(card?.fsrsCard.reps).toBe(3);
      expect((await getKnownWordsSet(db, 'zh')).has('银行')).toBe(false);
      expect(await getPendingSyncItems(db, NOW)).toEqual([]);
      db.close();
    });

    it('two ratings in the same millisecond both apply and both reach the Anki queue', async () => {
      const { db } = await createTestDb();
      await seedLinkedCard(db);

      await Promise.all([rateDueCardAtomic(db, rating()), rateDueCardAtomic(db, rating())]);

      const [card] = await getDueCards(db, 'zh', Infinity);
      expect(card?.fsrsCard.reps).toBe(5);
      expect(await getPendingSyncItems(db, NOW)).toHaveLength(2);
      db.close();
    });

    it('rejects a schedule that would move reps backwards and writes nothing', async () => {
      const { db } = await createTestDb();
      await seedLinkedCard(db);

      await expect(
        rateDueCardAtomic(db, rating({ schedule: () => makeSampleCard({ reps: 1 }) })),
      ).rejects.toThrow(InlayInvariantError);

      const [card] = await getDueCards(db, 'zh', Infinity);
      expect(card?.fsrsCard.reps).toBe(3);
      expect(await getPendingSyncItems(db, NOW)).toEqual([]);
      db.close();
    });
  });
});
