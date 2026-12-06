import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { z } from 'zod';
import { assertInvariant, InlayError } from './errors.js';
import {
  BackupSettingsSchema,
  sanitizeSettingsForBackup,
  type BackupSettings,
  type StorageAreaLike,
} from './settings.js';
import {
  SerializedFsrsCardSchema,
  type AnkiRating,
  TargetLangSchema,
  type DueCardEntry,
  type KnownWordEntry,
  type L1CacheEntry,
  type SavedSentenceEntry,
  type SerializedFsrsCard,
  type Settings,
  type SyncQueueItem,
  type TargetLang,
} from './types.js';

const DB_NAME = 'inlay_db';
const DB_VERSION = 2;
export const PRE_MIGRATION_BACKUP_KEY = 'pre_migration_backup';
const L1_CACHE_MAX_ENTRIES = 5_000;
const L1_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A row of the `dict_packs` store. Version 2 of the database created the store for downloadable
 * dictionary packs, which are not built yet, so it stays empty. It is kept, and DB_VERSION stays 2,
 * because a browser that already opened version 2 cannot open a lower version again.
 */
export interface StoredDictPack {
  id: string;
  kind: 'core' | 'pair';
  langKey: string;
  version: string;
  sha256: string;
  entryCount: number;
  byteSize: number;
  installedAt: number;
  payloadJson: string;
}

export interface InlayDBSchema extends DBSchema {
  known_words: {
    key: string;
    value: KnownWordEntry;
    indexes: {
      by_lang: TargetLang;
    };
  };
  due_cards: {
    key: string;
    value: DueCardEntry;
    indexes: {
      by_lang_due: [TargetLang, number];
    };
  };
  saved_sentences: {
    key: string;
    value: SavedSentenceEntry;
    indexes: {
      by_lang_created: [TargetLang, number];
    };
  };
  sync_queue: {
    key: string;
    value: SyncQueueItem;
    indexes: {
      by_next_retry: number;
    };
  };
  l1_cache: {
    key: string;
    value: L1CacheEntry;
    indexes: {
      by_lru: number;
    };
  };
  dict_packs: {
    key: string;
    value: StoredDictPack;
    indexes: {
      by_kind: 'core' | 'pair';
    };
  };
}

export type InlayDB = IDBPDatabase<InlayDBSchema>;

/**
 * Runs `work` in one readwrite transaction over `stores` and resolves once it has committed. Any
 * throw inside, an I/O failure or a failed invariant, aborts the transaction so none of its writes
 * land.
 */
async function inTx<const Names extends readonly StoreNames<InlayDBSchema>[], R>(
  db: InlayDB,
  stores: Names,
  work: (tx: IDBPTransaction<InlayDBSchema, Names, 'readwrite'>) => Promise<R>,
): Promise<R> {
  const tx = db.transaction(stores, 'readwrite');
  try {
    const result = await work(tx);
    await tx.done;
    return result;
  } catch (err) {
    // Keep the abort from surfacing as a second, unhandled rejection on tx.done.
    void tx.done.catch(() => {});
    try {
      tx.abort();
    } catch {
      // Already aborted (a failed request aborts it) or already committed.
    }
    throw err;
  }
}

export interface OpenDbOptions {
  dbName?: string;
  version?: number;
  storage?: StorageAreaLike;
  /** Clock for the pre-migration snapshot's `capturedAt`; defaults to `Date.now`. */
  nowFn?: () => number;
}

/**
 * The copy of the user's stores written to `pre_migration_backup` before a schema upgrade. Rows
 * are kept raw (as stored by the old version) so a restore never depends on the new schema.
 */
export const PreMigrationSnapshotSchema = z.object({
  migratedFromVersion: z.number().int().nonnegative(),
  migratedToVersion: z.number().int().positive(),
  capturedAt: z.string().min(1),
  knownWords: z.array(z.unknown()).optional(),
  dueCards: z.array(z.unknown()).optional(),
  savedSentences: z.array(z.unknown()).optional(),
});
export type PreMigrationSnapshot = z.infer<typeof PreMigrationSnapshotSchema>;

/**
 * Pure-TS SHA-256 hex digest for deterministic idempotent keys across Node, jsdom, and SW.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + (k[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function hashSentence(sourceSentence: string): string {
  return sha256Hex(sourceSentence.trim().replace(/\s+/g, ' ')).slice(0, 24);
}

function getOptionalChromeStorage(): StorageAreaLike | undefined {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  return undefined;
}

/**
 * Opens the versioned IndexedDB database (`inlay_db`) with forward-only migrations.
 *
 * Before an existing database is upgraded, its user stores are snapshotted to
 * `pre_migration_backup` in a separate step that finishes before the upgrade starts. The
 * snapshot cannot be written inside `upgrade`: awaiting a non-IndexedDB promise there (such as
 * `chrome.storage.local.set`) lets the version-change transaction auto-commit, and any schema
 * step after the await then throws `TransactionInactiveError`.
 */
export async function openInlayDb(options: OpenDbOptions = {}): Promise<InlayDB> {
  const dbName = options.dbName ?? DB_NAME;
  const version = options.version ?? DB_VERSION;
  const backupStorage = options.storage ?? getOptionalChromeStorage();

  if (backupStorage) {
    await snapshotBeforeUpgrade(dbName, version, backupStorage, options.nowFn ?? Date.now);
  }

  const db = await openDB<InlayDBSchema>(dbName, version, {
    // Only synchronous schema calls in here; see the note above.
    upgrade(upgradeDb) {
      if (!upgradeDb.objectStoreNames.contains('known_words')) {
        const knownStore = upgradeDb.createObjectStore('known_words', { keyPath: 'key' });
        knownStore.createIndex('by_lang', 'targetLang');
      }

      if (!upgradeDb.objectStoreNames.contains('due_cards')) {
        const dueStore = upgradeDb.createObjectStore('due_cards', { keyPath: 'key' });
        dueStore.createIndex('by_lang_due', ['targetLang', 'dueAt']);
      }

      if (!upgradeDb.objectStoreNames.contains('saved_sentences')) {
        const savedStore = upgradeDb.createObjectStore('saved_sentences', { keyPath: 'id' });
        savedStore.createIndex('by_lang_created', ['targetLang', 'createdAt']);
      }

      if (!upgradeDb.objectStoreNames.contains('sync_queue')) {
        const syncStore = upgradeDb.createObjectStore('sync_queue', { keyPath: 'id' });
        syncStore.createIndex('by_next_retry', 'nextRetryAt');
      }

      if (!upgradeDb.objectStoreNames.contains('l1_cache')) {
        const cacheStore = upgradeDb.createObjectStore('l1_cache', { keyPath: 'cacheKey' });
        cacheStore.createIndex('by_lru', 'lastAccessedAt');
      }

      // Version 2: reserved for dictionary packs (see StoredDictPack); nothing writes to it yet.
      if (!upgradeDb.objectStoreNames.contains('dict_packs')) {
        const packStore = upgradeDb.createObjectStore('dict_packs', { keyPath: 'id' });
        packStore.createIndex('by_kind', 'kind');
      }
    },
    // A newer worker wants to upgrade: release this connection so the upgrade is not blocked.
    blocking() {
      db.close();
    },
  });
  return db;
}

/** Each user store copied into the snapshot, and the snapshot field that holds its rows. */
const SNAPSHOT_FIELD_BY_STORE = {
  known_words: 'knownWords',
  due_cards: 'dueCards',
  saved_sentences: 'savedSentences',
} as const satisfies Record<string, keyof PreMigrationSnapshot>;
type SnapshotStore = keyof typeof SNAPSHOT_FIELD_BY_STORE;
const SNAPSHOT_STORES = Object.keys(SNAPSHOT_FIELD_BY_STORE) as SnapshotStore[];

/**
 * Writes the pre-migration snapshot when `dbName` exists at a version below `targetVersion`.
 * Fails (and leaves the database untouched at its old version) if the snapshot cannot be saved.
 */
async function snapshotBeforeUpgrade(
  dbName: string,
  targetVersion: number,
  backupStorage: StorageAreaLike,
  nowFn: () => number,
): Promise<void> {
  const existingVersion = await getExistingDbVersion(dbName);
  if (existingVersion === undefined || existingVersion >= targetVersion) {
    return;
  }

  // Opening without a version never triggers an upgrade on an existing database.
  const current = await openDB(dbName);
  const snapshot: PreMigrationSnapshot = {
    migratedFromVersion: existingVersion,
    migratedToVersion: targetVersion,
    capturedAt: new Date(nowFn()).toISOString(),
  };
  try {
    const present = SNAPSHOT_STORES.filter((name) => current.objectStoreNames.contains(name));
    if (present.length > 0) {
      const tx = current.transaction(present, 'readonly');
      const rows = await Promise.all(present.map((name) => tx.objectStore(name).getAll()));
      await tx.done;
      present.forEach((name, index) => {
        snapshot[SNAPSHOT_FIELD_BY_STORE[name]] = rows[index];
      });
    }
  } finally {
    current.close();
  }

  try {
    await backupStorage.set({ [PRE_MIGRATION_BACKUP_KEY]: snapshot });
  } catch (err) {
    throw new InlayError(
      'unavailable',
      'Could not back up your words before updating Inlay. Nothing was changed — please try again.',
      { cause: err },
    );
  }
}

async function getExistingDbVersion(dbName: string): Promise<number | undefined> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
    return undefined;
  }
  const dbs = await indexedDB.databases();
  return dbs.find((info) => info.name === dbName)?.version;
}

/**
 * The stored form of a known word: trimmed, and lowercased for Spanish and English because the
 * evaluator looks those words up lowercased (a word marked at the start of a sentence, "Hola", must
 * match "hola" everywhere else).
 */
export function knownWordLemma(targetLang: TargetLang, lemma: string): string {
  const trimmed = lemma.trim();
  return targetLang === 'es' || targetLang === 'en' ? trimmed.toLowerCase() : trimmed;
}

/**
 * `write` and `read_back` (a row this code just wrote) also require the stored form from
 * `knownWordLemma`. `read` covers every other row, including ones saved before Spanish and English
 * words were lowercased, so it checks only what has always held.
 */
function assertKnownWordInvariant(
  entry: KnownWordEntry,
  phase: 'write' | 'read_back' | 'read',
): void {
  const trimmed = entry.lemma.trim();
  assertInvariant(
    trimmed.length > 0 && entry.lemma === trimmed,
    `Known word lemma must be non-empty and trimmed (${phase})`,
  );
  assertInvariant(
    entry.key === `${entry.targetLang}:${trimmed}`,
    `Known word key mismatch (${phase})`,
  );
  if (phase !== 'read') {
    assertInvariant(
      entry.lemma === knownWordLemma(entry.targetLang, entry.lemma),
      `Known word lemma must be in its stored form (${phase})`,
    );
  }
}

function assertValidFsrsCard(
  card: SerializedFsrsCard,
  previousCard?: SerializedFsrsCard,
  phase: 'write' | 'read' = 'write',
): void {
  const parsedDueMs = Date.parse(card.due);
  assertInvariant(
    !Number.isNaN(parsedDueMs) && card.due.endsWith('Z'),
    `FSRS card due must be a valid UTC ISO timestamp ending in Z (${phase})`,
  );
  assertInvariant(
    Number.isInteger(card.reps) && card.reps >= 0,
    `FSRS card reps must be a non-negative integer (${phase})`,
  );
  if (previousCard !== undefined) {
    assertInvariant(
      card.reps >= previousCard.reps,
      `FSRS card reps must be monotonic non-decreasing (${phase})`,
    );
  }
}

export interface AddKnownWordInput {
  targetLang: TargetLang;
  lemma: string;
  source: KnownWordEntry['source'];
  addedAt?: number;
}

/**
 * Adds a known word idempotently with pair assertions on both write and read-back.
 */
export async function addKnownWord(db: InlayDB, input: AddKnownWordInput): Promise<KnownWordEntry> {
  const trimmedLemma = knownWordLemma(input.targetLang, input.lemma);
  assertInvariant(trimmedLemma.length > 0, 'Known word lemma must be non-empty');

  const key = `${input.targetLang}:${trimmedLemma}`;
  const entry: KnownWordEntry = {
    key,
    targetLang: input.targetLang,
    lemma: trimmedLemma,
    source: input.source,
    addedAt: input.addedAt ?? Date.now(),
  };

  assertKnownWordInvariant(entry, 'write');
  await db.put('known_words', entry);

  const readBack = await db.get('known_words', key);
  assertInvariant(readBack !== undefined, 'Known word missing immediately after write');
  assertKnownWordInvariant(readBack, 'read_back');
  return readBack;
}

export interface MarkWordKnownAtomicResult {
  entry: KnownWordEntry;
  removedDueCard?: DueCardEntry;
}

/**
 * Atomically marks a word as known in `known_words` and removes any matching study card
 * in `due_cards` inside a single `readwrite` transaction, returning the removed card for Undo.
 */
export async function markWordKnownAtomic(
  db: InlayDB,
  input: AddKnownWordInput,
): Promise<MarkWordKnownAtomicResult> {
  const trimmedLemma = knownWordLemma(input.targetLang, input.lemma);
  assertInvariant(trimmedLemma.length > 0, 'Known word lemma must be non-empty');

  const key = `${input.targetLang}:${trimmedLemma}`;
  const entry: KnownWordEntry = {
    key,
    targetLang: input.targetLang,
    lemma: trimmedLemma,
    source: input.source,
    addedAt: input.addedAt ?? Date.now(),
  };
  assertKnownWordInvariant(entry, 'write');

  let removedDueCard: DueCardEntry | undefined;
  await inTx(db, ['known_words', 'due_cards'], async (tx) => {
    const knownStore = tx.objectStore('known_words');
    const dueStore = tx.objectStore('due_cards');
    removedDueCard = await dueStore.get(key);
    await knownStore.put(entry);
    if (removedDueCard) {
      await dueStore.delete(key);
    }
  });

  const readBackKnown = await db.get('known_words', key);
  assertInvariant(
    readBackKnown !== undefined,
    'Known word missing immediately after atomic mark known',
  );
  assertKnownWordInvariant(readBackKnown, 'read_back');

  const readBackDue = await db.get('due_cards', key);
  assertInvariant(
    readBackDue === undefined,
    'Matching due card must not remain after atomic mark known',
  );

  return {
    entry: readBackKnown,
    ...(removedDueCard !== undefined ? { removedDueCard } : {}),
  };
}

/**
 * Atomically restores a Study Deck card into `due_cards` and optionally removes a matching
 * `'manual'` `known_words` row (for 100% Undo support on Mark Known / Remove).
 */
export async function restoreStudyCardAtomic(
  db: InlayDB,
  card: DueCardEntry,
  options: { removeManualKnown?: boolean } = {},
): Promise<DueCardEntry> {
  const trimmedLemma = card.lemma.trim();
  assertInvariant(
    trimmedLemma.length > 0 && card.lemma === trimmedLemma,
    'Restored study card lemma must be non-empty and trimmed',
  );
  const key = `${card.targetLang}:${trimmedLemma}`;
  assertInvariant(card.key === key, 'Restored study card key mismatch');
  assertValidFsrsCard(card.fsrsCard, undefined, 'write');

  const normalizedCard: DueCardEntry = {
    ...card,
    key,
    lemma: trimmedLemma,
    dueAt: Date.parse(card.fsrsCard.due),
  };

  let removedManualKnown = false;
  await inTx(db, ['due_cards', 'known_words'], async (tx) => {
    const dueStore = tx.objectStore('due_cards');
    const knownStore = tx.objectStore('known_words');
    const existingDue = await dueStore.get(key);
    if (existingDue) {
      assertValidFsrsCard(normalizedCard.fsrsCard, existingDue.fsrsCard, 'write');
    }
    await dueStore.put(normalizedCard);
    if (options.removeManualKnown) {
      const existingKnown = await knownStore.get(key);
      if (existingKnown && existingKnown.source === 'manual') {
        await knownStore.delete(key);
        removedManualKnown = true;
      }
    }
  });

  const readBackDue = await db.get('due_cards', key);
  assertInvariant(readBackDue !== undefined, 'Restored due card missing immediately after write');
  assertValidFsrsCard(readBackDue.fsrsCard, undefined, 'read');

  if (removedManualKnown) {
    const readBackKnown = await db.get('known_words', key);
    assertInvariant(
      readBackKnown === undefined,
      'Manual known word must be removed after restoring study card',
    );
  }

  return readBackDue;
}

export interface ImportVocabAtomicResult {
  knownImported: number;
  dueImported: number;
  totalImported: number;
}

/**
 * Writes imported known words and study cards in one transaction, so any failure rolls back the
 * whole import. Each card is merged with what is stored at write time (see DueCardMerge).
 */
export async function importKnownAndDueAtomic(
  db: InlayDB,
  knownInputs: readonly AddKnownWordInput[],
  dueChanges: readonly DueCardMerge[],
): Promise<ImportVocabAtomicResult> {
  if (knownInputs.length === 0 && dueChanges.length === 0) {
    return { knownImported: 0, dueImported: 0, totalImported: 0 };
  }

  const now = Date.now();
  const knownEntries: KnownWordEntry[] = [];
  for (const input of knownInputs) {
    const trimmed = knownWordLemma(input.targetLang, input.lemma);
    const entry: KnownWordEntry = {
      key: `${input.targetLang}:${trimmed}`,
      targetLang: input.targetLang,
      lemma: trimmed,
      source: input.source,
      addedAt: input.addedAt ?? now,
    };
    assertKnownWordInvariant(entry, 'write');
    knownEntries.push(entry);
  }

  const dueEntries: DueCardEntry[] = [];
  await inTx(db, ['known_words', 'due_cards'], async (tx) => {
    const knownStore = tx.objectStore('known_words');
    const dueStore = tx.objectStore('due_cards');
    // A lemma listed twice merges with its earlier row from this same import.
    const pending = new Map<string, DueCardEntry>();

    for (const change of dueChanges) {
      const trimmedLemma = change.lemma.trim();
      assertInvariant(trimmedLemma.length > 0, 'Due card lemma must be non-empty');
      const key = `${change.targetLang}:${trimmedLemma}`;
      const existing = pending.get(key) ?? (await dueStore.get(key));
      if (existing) assertValidFsrsCard(existing.fsrsCard, undefined, 'read');
      const fields = change.merge(existing);
      if (fields === 'keep') {
        assertInvariant(existing !== undefined, "A due card merge may only 'keep' a card that exists");
        continue;
      }
      pending.set(
        key,
        buildDueCardEntry(key, change.targetLang, trimmedLemma, fields, existing?.fsrsCard, now),
      );
    }
    dueEntries.push(...pending.values());

    for (const entry of knownEntries) {
      await knownStore.put(entry);
    }
    for (const entry of dueEntries) {
      await dueStore.put(entry);
    }
  });

  const sampleKnown = knownEntries[0];
  if (sampleKnown) {
    const readBackKnown = await db.get('known_words', sampleKnown.key);
    assertInvariant(readBackKnown !== undefined, 'Imported known word sample missing after write');
    assertKnownWordInvariant(readBackKnown, 'read_back');
  }
  const sampleDue = dueEntries[0];
  if (sampleDue) {
    const readBackDue = await db.get('due_cards', sampleDue.key);
    assertInvariant(readBackDue !== undefined, 'Imported due card sample missing after write');
    assertValidFsrsCard(readBackDue.fsrsCard, undefined, 'read');
  }

  return {
    knownImported: knownEntries.length,
    dueImported: dueEntries.length,
    totalImported: knownEntries.length + dueEntries.length,
  };
}

/**
 * Inserts multiple known words in a single atomic transaction with invariant checks.
 */
export async function addKnownWordsBulk(
  db: InlayDB,
  inputs: readonly AddKnownWordInput[],
): Promise<number> {
  if (inputs.length === 0) {
    return 0;
  }

  const now = Date.now();
  const entries: KnownWordEntry[] = [];
  for (const input of inputs) {
    const trimmed = knownWordLemma(input.targetLang, input.lemma);
    const entry: KnownWordEntry = {
      key: `${input.targetLang}:${trimmed}`,
      targetLang: input.targetLang,
      lemma: trimmed,
      source: input.source,
      addedAt: input.addedAt ?? now,
    };
    assertKnownWordInvariant(entry, 'write');
    entries.push(entry);
  }

  await inTx(db, ['known_words'], async (tx) => {
    for (const entry of entries) {
      await tx.objectStore('known_words').put(entry);
    }
  });

  const sample = entries[0];
  if (sample) {
    const readBack = await db.get('known_words', sample.key);
    assertInvariant(readBack !== undefined, 'Bulk known word sample missing after write');
    assertKnownWordInvariant(readBack, 'read_back');
  }
  return entries.length;
}

/**
 * Atomically replaces all `'preset'` known words for `targetLang` inside a single `readwrite`
 * transaction while preserving all non-preset entries (`'manual'`, `'anki'`, `'zhenzhu'`).
 */
export async function replacePresetKnownWords(
  db: InlayDB,
  targetLang: TargetLang,
  lemmas: readonly string[],
  addedAt: number = Date.now(),
): Promise<number> {
  const uniqueTrimmed: string[] = [];
  const seen = new Set<string>();
  for (const raw of lemmas) {
    const trimmed = knownWordLemma(targetLang, raw);
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    uniqueTrimmed.push(trimmed);
  }

  const insertedEntries: KnownWordEntry[] = [];
  await inTx(db, ['known_words'], async (tx) => {
    const store = tx.objectStore('known_words');
    const byLangIndex = store.index('by_lang');
    const existingRows = await byLangIndex.getAll(targetLang);

    const protectedLemmas = new Set<string>();
    for (const row of existingRows) {
      assertKnownWordInvariant(row, 'read');
      if (row.source === 'preset') {
        await store.delete(row.key);
      } else {
        protectedLemmas.add(knownWordLemma(targetLang, row.lemma));
      }
    }

    for (const lemma of uniqueTrimmed) {
      if (protectedLemmas.has(lemma)) {
        continue;
      }
      const entry: KnownWordEntry = {
        key: `${targetLang}:${lemma}`,
        targetLang,
        lemma,
        source: 'preset',
        addedAt,
      };
      assertKnownWordInvariant(entry, 'write');
      await store.put(entry);
      insertedEntries.push(entry);
    }
  });

  const sample = insertedEntries[0];
  if (sample) {
    const readBack = await db.get('known_words', sample.key);
    assertInvariant(readBack !== undefined, 'Replaced preset known word sample missing after write');
    assertKnownWordInvariant(readBack, 'read_back');
  }
  return insertedEntries.length;
}

/**
 * Counts known words for `targetLang` via the `by_lang` index without loading records into memory.
 */
export async function countKnownWords(db: InlayDB, targetLang: TargetLang): Promise<number> {
  return db.countFromIndex('known_words', 'by_lang', targetLang);
}

/**
 * Returns the set of known lemmas for `targetLang`, verifying key invariants on read.
 */
export async function getKnownWordsSet(db: InlayDB, targetLang: TargetLang): Promise<Set<string>> {
  const rows = await db.getAllFromIndex('known_words', 'by_lang', targetLang);
  const set = new Set<string>();
  for (const row of rows) {
    assertKnownWordInvariant(row, 'read');
    // Folded again on read: rows saved before Spanish and English words were lowercased.
    set.add(knownWordLemma(targetLang, row.lemma));
  }
  return set;
}

/**
 * Returns the set of explicitly known lemmas for `targetLang` (`source !== 'preset'`),
 * verifying key invariants on read.
 */
export async function getExplicitKnownWordsSet(
  db: InlayDB,
  targetLang: TargetLang,
): Promise<Set<string>> {
  const rows = await db.getAllFromIndex('known_words', 'by_lang', targetLang);
  const set = new Set<string>();
  for (const row of rows) {
    assertKnownWordInvariant(row, 'read');
    if (row.source !== 'preset') {
      set.add(knownWordLemma(targetLang, row.lemma));
    }
  }
  return set;
}

export async function removeKnownWord(
  db: InlayDB,
  targetLang: TargetLang,
  lemma: string,
): Promise<void> {
  const trimmed = lemma.trim();
  assertInvariant(trimmed.length > 0, 'Cannot remove empty known word lemma');
  // The exact key too: a row saved before Spanish and English words were lowercased keeps its case.
  await inTx(db, ['known_words'], async (tx) => {
    const store = tx.objectStore('known_words');
    await store.delete(`${targetLang}:${trimmed}`);
    await store.delete(`${targetLang}:${knownWordLemma(targetLang, trimmed)}`);
  });
}

export interface ListKnownWordsOptions {
  targetLang: TargetLang;
  sourceFilter?: 'all' | 'user' | 'preset';
  query?: string;
  limit?: number;
  offset?: number;
}

export interface ListKnownWordsResult {
  items: KnownWordEntry[];
  total: number;
  hasMore: boolean;
  userCount: number;
  presetCount: number;
}

/**
 * Lists known words for `targetLang` with source filtering, case-insensitive lemma search,
 * newest-first sorting, and bounded pagination `[1, 200]`.
 */
export async function listKnownWords(
  db: InlayDB,
  options: ListKnownWordsOptions,
): Promise<ListKnownWordsResult> {
  const rows = await db.getAllFromIndex('known_words', 'by_lang', options.targetLang);
  let userCount = 0;
  let presetCount = 0;
  for (const row of rows) {
    assertKnownWordInvariant(row, 'read');
    if (row.source === 'preset') {
      presetCount += 1;
    } else {
      userCount += 1;
    }
  }

  const sourceFilter = options.sourceFilter ?? 'all';
  const normalizedQuery = (options.query ?? '').trim().toLowerCase();

  const filtered = rows.filter((row) => {
    if (sourceFilter === 'user' && row.source === 'preset') return false;
    if (sourceFilter === 'preset' && row.source !== 'preset') return false;
    if (normalizedQuery && !row.lemma.toLowerCase().includes(normalizedQuery)) return false;
    return true;
  });

  filtered.sort((a, b) => b.addedAt - a.addedAt || a.lemma.localeCompare(b.lemma));

  const clampedLimit = Math.max(1, Math.min(200, Math.trunc(options.limit ?? 50)));
  const safeOffset = Math.max(0, Math.trunc(options.offset ?? 0));
  const items = filtered.slice(safeOffset, safeOffset + clampedLimit);

  return {
    items,
    total: filtered.length,
    hasMore: safeOffset + items.length < filtered.length,
    userCount,
    presetCount,
  };
}

export interface ListStudyCardsOptions {
  targetLang: TargetLang;
  query?: string;
  limit?: number;
  offset?: number;
  nowMs?: number;
}

export interface ListStudyCardsResult {
  items: DueCardEntry[];
  total: number;
  unfilteredTotal: number;
  hasMore: boolean;
  dueNowCount: number;
}

/**
 * Lists all study cards (`due_cards`) for `targetLang` sorted by earliest `dueAt`,
 * supporting search across lemma/reading/gloss and bounded pagination `[1, 200]`.
 */
export async function listStudyCards(
  db: InlayDB,
  options: ListStudyCardsOptions,
): Promise<ListStudyCardsResult> {
  const rows = await getDueCards(db, options.targetLang, Infinity);
  const nowMs = options.nowMs ?? Date.now();
  let dueNowCount = 0;
  for (const row of rows) {
    if (row.dueAt <= nowMs) {
      dueNowCount += 1;
    }
  }

  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const filtered = normalizedQuery
    ? rows.filter(
        (row) =>
          row.lemma.toLowerCase().includes(normalizedQuery) ||
          row.reading.toLowerCase().includes(normalizedQuery) ||
          row.gloss.toLowerCase().includes(normalizedQuery),
      )
    : rows;

  const sorted = [...filtered].sort((a, b) => a.dueAt - b.dueAt || a.lemma.localeCompare(b.lemma));
  const clampedLimit = Math.max(1, Math.min(200, Math.trunc(options.limit ?? 50)));
  const safeOffset = Math.max(0, Math.trunc(options.offset ?? 0));
  const items = sorted.slice(safeOffset, safeOffset + clampedLimit);

  return {
    items,
    total: sorted.length,
    unfilteredTotal: rows.length,
    hasMore: safeOffset + items.length < sorted.length,
    dueNowCount,
  };
}

/**
 * Removes a study card from `due_cards` if present, returning `true` when deleted.
 */
export async function removeDueCard(
  db: InlayDB,
  targetLang: TargetLang,
  lemma: string,
): Promise<boolean> {
  const trimmed = lemma.trim();
  assertInvariant(trimmed.length > 0, 'Cannot remove empty due card lemma');
  const key = `${targetLang}:${trimmed}`;
  const existing = await db.get('due_cards', key);
  if (!existing) {
    return false;
  }
  await db.delete('due_cards', key);
  return true;
}

export interface UpsertDueCardInput {
  targetLang: TargetLang;
  lemma: string;
  reading: string;
  gloss: string;
  fsrsCard: SerializedFsrsCard;
  source: DueCardEntry['source'];
  ankiCardId?: number;
  updatedAt?: number;
}

/** What a merge writes for one card; key, lemma and dueAt are derived from it. */
export type DueCardFields = Omit<UpsertDueCardInput, 'targetLang' | 'lemma'>;

/**
 * A change to one study card computed from what is stored at write time, inside the write's own
 * transaction, so a rating that commits in between is merged instead of overwritten.
 * `merge` returns 'keep' to leave an existing card untouched.
 */
export interface DueCardMerge {
  targetLang: TargetLang;
  lemma: string;
  merge: (existing: DueCardEntry | undefined) => DueCardFields | 'keep';
}

/** Builds the stored row for `fields`, asserting the FSRS card may follow `prior`. */
function buildDueCardEntry(
  key: string,
  targetLang: TargetLang,
  lemma: string,
  fields: DueCardFields,
  prior: SerializedFsrsCard | undefined,
  nowMs: number,
): DueCardEntry {
  assertValidFsrsCard(fields.fsrsCard, prior, 'write');
  return {
    key,
    targetLang,
    lemma,
    reading: fields.reading,
    gloss: fields.gloss,
    fsrsCard: fields.fsrsCard,
    source: fields.source,
    ...(fields.ankiCardId !== undefined ? { ankiCardId: fields.ankiCardId } : {}),
    dueAt: Date.parse(fields.fsrsCard.due),
    updatedAt: fields.updatedAt ?? nowMs,
  };
}

/**
 * Reads, merges and writes one study card in a single transaction, with write+read pair assertions
 * on `due` and monotonic `reps`. Returns the card as stored afterwards.
 */
export async function mergeDueCard(db: InlayDB, change: DueCardMerge): Promise<DueCardEntry> {
  const trimmedLemma = change.lemma.trim();
  assertInvariant(trimmedLemma.length > 0, 'Due card lemma must be non-empty');
  const key = `${change.targetLang}:${trimmedLemma}`;

  const prior = await inTx(db, ['due_cards'], async (tx) => {
    const store = tx.objectStore('due_cards');
    const existing = await store.get(key);
    if (existing) assertValidFsrsCard(existing.fsrsCard, undefined, 'read');
    const fields = change.merge(existing);
    if (fields === 'keep') {
      assertInvariant(existing !== undefined, "A due card merge may only 'keep' a card that exists");
      return existing.fsrsCard;
    }
    await store.put(
      buildDueCardEntry(key, change.targetLang, trimmedLemma, fields, existing?.fsrsCard, Date.now()),
    );
    return existing?.fsrsCard;
  });

  const readBack = await db.get('due_cards', key);
  assertInvariant(readBack !== undefined, 'Due card missing immediately after write');
  assertValidFsrsCard(readBack.fsrsCard, prior, 'read');
  return readBack;
}

/** Writes `input` as the card's new state, atomically with the read it is checked against. */
export async function upsertDueCard(db: InlayDB, input: UpsertDueCardInput): Promise<DueCardEntry> {
  const { targetLang, lemma, ...fields } = input;
  return mergeDueCard(db, { targetLang, lemma, merge: () => fields });
}

export interface RateDueCardInput {
  targetLang: TargetLang;
  lemma: string;
  rating: AnkiRating;
  /** Overrides the stored reading/gloss when the caller has fresher text. */
  reading?: string;
  gloss?: string;
  /** Computes the next FSRS card from the stored one (or a new card when there is none). */
  schedule: (existing: SerializedFsrsCard | undefined) => SerializedFsrsCard;
  /** Queue the answer for Anki when the card is linked to an Anki card. */
  queueAnkiAnswer: boolean;
  nowMs: number;
}

export interface RateDueCardResult {
  updatedCard: DueCardEntry;
  /** Set when an Anki answer was queued in the same transaction. */
  queuedSyncItemId?: string;
}

/**
 * Applies one review rating atomically: the card's new schedule, the Known state the rating implies
 * ('easy' adds the word, 'again' removes it) and the queued Anki answer commit together or not at
 * all. The card is read inside the transaction, so two quick ratings apply one after the other
 * instead of both scheduling from the same base card.
 */
export async function rateDueCardAtomic(
  db: InlayDB,
  input: RateDueCardInput,
): Promise<RateDueCardResult> {
  const trimmedLemma = input.lemma.trim();
  assertInvariant(trimmedLemma.length > 0, 'Rated due card lemma must be non-empty');
  const key = `${input.targetLang}:${trimmedLemma}`;

  let queuedSyncItemId: string | undefined;
  let previousCard: SerializedFsrsCard | undefined;
  await inTx(db, ['due_cards', 'known_words', 'sync_queue'], async (tx) => {
    const dueStore = tx.objectStore('due_cards');
    const existing = await dueStore.get(key);
    if (existing) {
      assertValidFsrsCard(existing.fsrsCard, undefined, 'read');
    }
    previousCard = existing?.fsrsCard;
    const nextCard = input.schedule(previousCard);
    assertValidFsrsCard(nextCard, previousCard, 'write');

    const entry: DueCardEntry = {
      key,
      targetLang: input.targetLang,
      lemma: trimmedLemma,
      reading: input.reading ?? existing?.reading ?? '',
      gloss: input.gloss ?? existing?.gloss ?? '',
      fsrsCard: nextCard,
      source: existing?.source ?? 'local',
      ...(existing?.ankiCardId !== undefined ? { ankiCardId: existing.ankiCardId } : {}),
      dueAt: Date.parse(nextCard.due),
      updatedAt: input.nowMs,
    };
    await dueStore.put(entry);

    if (input.rating === 'easy') {
      const known: KnownWordEntry = {
        key,
        targetLang: input.targetLang,
        lemma: trimmedLemma,
        source: 'manual',
        addedAt: input.nowMs,
      };
      assertKnownWordInvariant(known, 'write');
      await tx.objectStore('known_words').put(known);
    } else if (input.rating === 'again') {
      await tx.objectStore('known_words').delete(key);
    }

    if (input.queueAnkiAnswer && entry.ankiCardId !== undefined) {
      // The random part keeps two ratings in the same millisecond from overwriting each other.
      queuedSyncItemId = `anki_answer:${key}:${input.nowMs}:${crypto.randomUUID()}`;
      await tx.objectStore('sync_queue').put({
        id: queuedSyncItemId,
        target: 'anki',
        action: 'answer_card',
        payload: { ankiCardId: entry.ankiCardId, rating: input.rating },
        attempts: 0,
        nextRetryAt: input.nowMs,
        createdAt: input.nowMs,
      });
    }

    // Checked inside the transaction so a violation aborts every write instead of reporting a
    // failure for a rating that is already saved (which the user would then repeat).
    if (input.rating === 'easy' || input.rating === 'again') {
      const knownAfter = await tx.objectStore('known_words').get(key);
      assertInvariant(
        (knownAfter !== undefined) === (input.rating === 'easy'),
        `Known state after an '${input.rating}' rating does not match the rating`,
      );
    }
    if (queuedSyncItemId !== undefined) {
      assertInvariant(
        (await tx.objectStore('sync_queue').get(queuedSyncItemId)) !== undefined,
        'Queued Anki answer missing before commit',
      );
    }
  });

  const readBack = await db.get('due_cards', key);
  assertInvariant(readBack !== undefined, 'Due card missing immediately after rating');
  assertValidFsrsCard(readBack.fsrsCard, previousCard, 'read');

  return { updatedCard: readBack, ...(queuedSyncItemId !== undefined ? { queuedSyncItemId } : {}) };
}

/**
 * Counts due cards for `targetLang` up to `dueBeforeMs` (`Infinity` counts the entire study deck)
 * via the `by_lang_due` index without deserializing records.
 */
export async function countDueCards(
  db: InlayDB,
  targetLang: TargetLang,
  dueBeforeMs: number = Date.now(),
): Promise<number> {
  const upperBound = Number.isFinite(dueBeforeMs) ? dueBeforeMs : Number.MAX_SAFE_INTEGER;
  const range = IDBKeyRange.bound([targetLang, 0], [targetLang, upperBound]);
  return db.countFromIndex('due_cards', 'by_lang_due', range);
}

/**
 * Fetches due cards for `targetLang` (either due by `dueBeforeMs` or all cards when `dueBeforeMs === Infinity`).
 */
export async function getDueCards(
  db: InlayDB,
  targetLang: TargetLang,
  dueBeforeMs: number = Date.now(),
): Promise<DueCardEntry[]> {
  const upperBound = Number.isFinite(dueBeforeMs) ? dueBeforeMs : Number.MAX_SAFE_INTEGER;
  const range = IDBKeyRange.bound([targetLang, 0], [targetLang, upperBound]);
  const rows = await db.getAllFromIndex('due_cards', 'by_lang_due', range);
  for (const row of rows) {
    assertValidFsrsCard(row.fsrsCard, undefined, 'read');
  }
  return rows;
}

export async function getDueCardByLemma(
  db: InlayDB,
  targetLang: TargetLang,
  lemma: string,
): Promise<DueCardEntry | undefined> {
  const trimmed = lemma.trim();
  if (!trimmed) return undefined;
  const row = await db.get('due_cards', `${targetLang}:${trimmed}`);
  if (row) {
    assertValidFsrsCard(row.fsrsCard, undefined, 'read');
  }
  return row;
}

export interface SaveSentenceInput {
  targetLang: TargetLang;
  lemma: string;
  reading: string;
  gloss: string;
  sourceSentence: string;
  targetSentence: string;
  pageHost: string;
  enqueueAnki?: boolean;
  createdAt?: number;
  /** Creates a study card for the lemma with this schedule when it has none, in the same write. */
  newStudyCard?: SerializedFsrsCard;
}

export interface SaveSentenceResult {
  entry: SavedSentenceEntry;
  created: boolean;
  queuedSync: boolean;
}

/**
 * Idempotently persists a saved sentence keyed by `${targetLang}:${lemma}:${sentenceHash}`.
 * Duplicate saves return the existing active row; previously soft-deleted rows are restored.
 */
export async function saveSentenceIdempotent(
  db: InlayDB,
  input: SaveSentenceInput,
): Promise<SaveSentenceResult> {
  const lemma = input.lemma.trim();
  assertInvariant(lemma.length > 0, 'Saved sentence lemma must be non-empty');
  assertInvariant(input.sourceSentence.trim().length > 0, 'Source sentence must be non-empty');

  const sentenceHash = hashSentence(input.sourceSentence);
  const id = `${input.targetLang}:${lemma}:${sentenceHash}`;
  const now = input.createdAt ?? Date.now();

  return inTx(db, ['saved_sentences', 'sync_queue', 'due_cards'], async (tx) => {
    const savedStore = tx.objectStore('saved_sentences');
    const syncStore = tx.objectStore('sync_queue');

    const existing = await savedStore.get(id);
    let entry: SavedSentenceEntry;
    let created = false;

    if (existing && (existing.deletedAt === undefined || existing.deletedAt === null)) {
      entry = existing;
    } else if (existing) {
      entry = {
        ...existing,
        reading: input.reading || existing.reading,
        gloss: input.gloss || existing.gloss,
        targetSentence: input.targetSentence || existing.targetSentence,
        deletedAt: null,
      };
      await savedStore.put(entry);
      created = false;
    } else {
      entry = {
        id,
        targetLang: input.targetLang,
        lemma,
        reading: input.reading,
        gloss: input.gloss,
        sourceSentence: input.sourceSentence,
        targetSentence: input.targetSentence,
        pageHost: input.pageHost,
        createdAt: now,
        deletedAt: null,
      };
      await savedStore.put(entry);
      created = true;
    }

    let queuedSync = false;
    if (input.enqueueAnki) {
      const syncId = `anki_add:${id}`;
      const existingSync = await syncStore.get(syncId);
      if (!existingSync) {
        await syncStore.put({
          id: syncId,
          target: 'anki',
          action: 'add_note',
          payload: {
            savedId: id,
            targetLang: entry.targetLang,
            lemma: entry.lemma,
            reading: entry.reading,
            gloss: entry.gloss,
            sourceSentence: entry.sourceSentence,
            targetSentence: entry.targetSentence,
          },
          attempts: 0,
          nextRetryAt: now,
          createdAt: now,
        });
        queuedSync = true;
      }
    }

    if (input.newStudyCard !== undefined) {
      const dueStore = tx.objectStore('due_cards');
      const cardKey = `${input.targetLang}:${lemma}`;
      if ((await dueStore.get(cardKey)) === undefined) {
        const card = buildDueCardEntry(
          cardKey,
          input.targetLang,
          lemma,
          {
            reading: input.reading,
            gloss: input.gloss,
            fsrsCard: input.newStudyCard,
            source: 'local',
            updatedAt: now,
          },
          undefined,
          now,
        );
        await dueStore.put(card);
      }
    }

    return { entry, created, queuedSync };
  });
}

/**
 * Soft-deletes a saved sentence so the user can Undo without data loss.
 */
export async function softDeleteSavedSentence(
  db: InlayDB,
  id: string,
  deletedAt: number = Date.now(),
): Promise<boolean> {
  const existing = await db.get('saved_sentences', id);
  if (!existing) {
    return false;
  }
  await db.put('saved_sentences', {
    ...existing,
    deletedAt,
  });
  return true;
}

/**
 * Restores a soft-deleted saved sentence.
 */
export async function restoreSavedSentence(db: InlayDB, id: string): Promise<boolean> {
  const existing = await db.get('saved_sentences', id);
  if (!existing) {
    return false;
  }
  await db.put('saved_sentences', {
    ...existing,
    deletedAt: null,
  });
  return true;
}

export interface ListSavedSentencesOptions {
  targetLang?: TargetLang;
  includeDeleted?: boolean;
  limit?: number;
}

export async function listSavedSentences(
  db: InlayDB,
  options: ListSavedSentencesOptions = {},
): Promise<SavedSentenceEntry[]> {
  const rows = options.targetLang
    ? await db.getAllFromIndex(
        'saved_sentences',
        'by_lang_created',
        IDBKeyRange.bound([options.targetLang, 0], [options.targetLang, Number.MAX_SAFE_INTEGER]),
      )
    : await db.getAll('saved_sentences');

  const filtered = options.includeDeleted
    ? rows
    : rows.filter((row) => row.deletedAt === undefined || row.deletedAt === null);

  filtered.sort((a, b) => b.createdAt - a.createdAt);
  const limit = options.limit ?? 200;
  return filtered.slice(0, limit);
}

export interface QuerySavedSentencesOptions {
  targetLang: TargetLang;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface QuerySavedSentencesResult {
  items: SavedSentenceEntry[];
  total: number;
  hasMore: boolean;
}

/**
 * Queries active (non-deleted) saved sentences for `targetLang` with search across
 * lemma, reading, gloss, sourceSentence, targetSentence, and pageHost, plus bounded pagination.
 */
export async function querySavedSentences(
  db: InlayDB,
  options: QuerySavedSentencesOptions,
): Promise<QuerySavedSentencesResult> {
  const rows = await db.getAllFromIndex(
    'saved_sentences',
    'by_lang_created',
    IDBKeyRange.bound([options.targetLang, 0], [options.targetLang, Number.MAX_SAFE_INTEGER]),
  );

  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const active = rows.filter((row) => {
    if (row.deletedAt !== undefined && row.deletedAt !== null) return false;
    if (!normalizedQuery) return true;
    return (
      row.lemma.toLowerCase().includes(normalizedQuery) ||
      row.reading.toLowerCase().includes(normalizedQuery) ||
      row.gloss.toLowerCase().includes(normalizedQuery) ||
      row.sourceSentence.toLowerCase().includes(normalizedQuery) ||
      row.targetSentence.toLowerCase().includes(normalizedQuery) ||
      row.pageHost.toLowerCase().includes(normalizedQuery)
    );
  });

  active.sort((a, b) => b.createdAt - a.createdAt);

  const clampedLimit = Math.max(1, Math.min(200, Math.trunc(options.limit ?? 50)));
  const safeOffset = Math.max(0, Math.trunc(options.offset ?? 0));
  const items = active.slice(safeOffset, safeOffset + clampedLimit);

  return {
    items,
    total: active.length,
    hasMore: safeOffset + items.length < active.length,
  };
}

/**
 * Counts all active (non-deleted) saved sentences for `targetLang` without truncation.
 */
export async function countActiveSavedSentences(
  db: InlayDB,
  targetLang?: TargetLang,
): Promise<number> {
  const rows = targetLang
    ? await db.getAllFromIndex(
        'saved_sentences',
        'by_lang_created',
        IDBKeyRange.bound([targetLang, 0], [targetLang, Number.MAX_SAFE_INTEGER]),
      )
    : await db.getAll('saved_sentences');
  let count = 0;
  for (const row of rows) {
    if (row.deletedAt === undefined || row.deletedAt === null) {
      count += 1;
    }
  }
  return count;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const maybeDomErr = err as { name?: string; code?: number; message?: string };
  return (
    maybeDomErr.name === 'QuotaExceededError' ||
    maybeDomErr.code === 22 ||
    (typeof maybeDomErr.message === 'string' && maybeDomErr.message.includes('QuotaExceeded'))
  );
}

/**
 * Reads an L1 cache entry if present and unexpired (7d TTL), updating `lastAccessedAt`.
 */
export async function getL1Cache(
  db: InlayDB,
  cacheKey: string,
  nowMs: number = Date.now(),
): Promise<L1CacheEntry | null> {
  const entry = await db.get('l1_cache', cacheKey);
  if (!entry) {
    return null;
  }
  if (nowMs - entry.createdAt > L1_CACHE_TTL_MS) {
    await db.delete('l1_cache', cacheKey);
    return null;
  }
  const updated: L1CacheEntry = {
    ...entry,
    lastAccessedAt: nowMs,
  };
  await db.put('l1_cache', updated);
  return updated;
}

/**
 * Reads a cache entry and parses its value. An entry that no longer matches `schema` (written by an
 * older release, or corrupted) is deleted and reported as a miss, so the caller recomputes it.
 */
export async function getL1CacheValue<T>(
  db: InlayDB,
  cacheKey: string,
  schema: z.ZodType<T>,
  nowMs: number = Date.now(),
): Promise<T | null> {
  const entry = await getL1Cache(db, cacheKey, nowMs);
  if (!entry) {
    return null;
  }
  const parsed = schema.safeParse(entry.value);
  if (!parsed.success) {
    await db.delete('l1_cache', cacheKey);
    return null;
  }
  return parsed.data;
}

async function evictOldestL1Entries(db: InlayDB, countToEvict: number): Promise<number> {
  if (countToEvict <= 0) {
    return 0;
  }
  const tx = db.transaction('l1_cache', 'readwrite');
  const index = tx.store.index('by_lru');
  let cursor = await index.openCursor();
  let evicted = 0;
  while (cursor && evicted < countToEvict) {
    await cursor.delete();
    evicted += 1;
    cursor = await cursor.continue();
  }
  await tx.done;
  return evicted;
}

export interface PutL1CacheInput {
  cacheKey: string;
  kind: L1CacheEntry['kind'];
  value: unknown;
  sizeBytes?: number;
}

export interface PutL1CacheOptions {
  maxEntries?: number;
}

/**
 * Writes an L1 cache entry bounded to `5,000` entries.
 * On `QuotaExceededError`, evicts the oldest 50% of `l1_cache` and retries once
 * without touching user vocab or saved sentences.
 */
export async function putL1Cache(
  db: InlayDB,
  input: PutL1CacheInput,
  nowMs: number = Date.now(),
  options: PutL1CacheOptions = {},
): Promise<L1CacheEntry> {
  const maxEntries = options.maxEntries ?? L1_CACHE_MAX_ENTRIES;
  const serializedSize =
    input.sizeBytes ?? new TextEncoder().encode(JSON.stringify(input.value) ?? '').length;

  const entry: L1CacheEntry = {
    cacheKey: input.cacheKey,
    kind: input.kind,
    value: input.value,
    sizeBytes: serializedSize,
    createdAt: nowMs,
    lastAccessedAt: nowMs,
  };

  const count = await db.count('l1_cache');
  if (count >= maxEntries) {
    await evictOldestL1Entries(db, count - maxEntries + 1);
  }

  try {
    await db.put('l1_cache', entry);
    return entry;
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      throw err;
    }
    const currentCount = await db.count('l1_cache');
    const half = Math.max(1, Math.ceil(currentCount / 2));
    await evictOldestL1Entries(db, half);
    await db.put('l1_cache', entry);
    return entry;
  }
}

export async function clearL1Cache(db: InlayDB): Promise<void> {
  await db.clear('l1_cache');
}

export async function getL1CacheCount(db: InlayDB): Promise<number> {
  return db.count('l1_cache');
}

export async function getPendingSyncItems(
  db: InlayDB,
  nowMs: number = Date.now(),
  limit: number = 50,
): Promise<SyncQueueItem[]> {
  const range = IDBKeyRange.upperBound(nowMs);
  return db.getAllFromIndex('sync_queue', 'by_next_retry', range, limit);
}

export async function getSyncQueueCount(db: InlayDB): Promise<number> {
  return db.count('sync_queue');
}

export async function removeSyncItem(db: InlayDB, id: string): Promise<void> {
  await db.delete('sync_queue', id);
}

export async function markSyncItemRetry(
  db: InlayDB,
  id: string,
  nowMs: number = Date.now(),
): Promise<SyncQueueItem | null> {
  const item = await db.get('sync_queue', id);
  if (!item) {
    return null;
  }
  const nextAttempts = item.attempts + 1;
  const backoffMs = Math.min(30 * 60 * 1000, 5_000 * 2 ** Math.min(nextAttempts, 10));
  const updated: SyncQueueItem = {
    ...item,
    attempts: nextAttempts,
    nextRetryAt: nowMs + backoffMs,
  };
  await db.put('sync_queue', updated);
  return updated;
}

const KnownWordBackupSchema = z.object({
  key: z.string().min(1).max(200),
  targetLang: TargetLangSchema,
  lemma: z.string().min(1).max(128),
  source: z.enum(['preset', 'manual', 'anki', 'zhenzhu']),
  addedAt: z.number().finite().nonnegative(),
});

const DueCardBackupSchema = z.object({
  key: z.string().min(1).max(200),
  targetLang: TargetLangSchema,
  lemma: z.string().min(1).max(128),
  reading: z.string().max(256),
  gloss: z.string().max(512),
  fsrsCard: SerializedFsrsCardSchema,
  source: z.enum(['local', 'anki', 'zhenzhu']),
  ankiCardId: z.number().int().nonnegative().optional(),
  dueAt: z.number().finite().nonnegative(),
  updatedAt: z.number().finite().nonnegative(),
});

const SavedSentenceBackupSchema = z.object({
  id: z.string().min(1).max(256),
  targetLang: TargetLangSchema,
  lemma: z.string().trim().min(1).max(128),
  reading: z.string().max(256),
  gloss: z.string().max(512),
  sourceSentence: z.string().trim().min(1).max(1000),
  targetSentence: z.string().trim().min(1).max(1000),
  pageHost: z.string().max(255),
  createdAt: z.number().finite().nonnegative(),
  deletedAt: z.number().finite().nonnegative().nullable().optional(),
});

const ZhenzhuCardExportSchema = z.object({
  term: z.string().min(1),
  reading: z.string(),
  meaning: z.string(),
  sentence: z.string(),
  targetLang: TargetLangSchema,
  fsrsCard: SerializedFsrsCardSchema.optional(),
});

export type ZhenzhuCardExport = z.infer<typeof ZhenzhuCardExportSchema>;

const BackupPayloadSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().datetime({ offset: true }),
  settings: BackupSettingsSchema,
  knownWords: z.array(KnownWordBackupSchema).max(50_000),
  dueCards: z.array(DueCardBackupSchema).max(50_000),
  savedSentences: z.array(SavedSentenceBackupSchema).max(50_000),
  zhenzhuCards: z.array(ZhenzhuCardExportSchema).max(50_000).optional(),
});

export interface ExportBackupResult {
  version: 1;
  exportedAt: string;
  settings: BackupSettings;
  knownWords: KnownWordEntry[];
  dueCards: DueCardEntry[];
  savedSentences: SavedSentenceEntry[];
  zhenzhuCards: ZhenzhuCardExport[];
}

/**
 * Exports all user learning data + Zhenzhu-compatible cards as JSON, strictly excluding `apiKey`.
 */
export async function exportUserBackupJson(db: InlayDB, settings: Settings): Promise<string> {
  const [knownWords, dueCards, savedSentences] = await Promise.all([
    db.getAll('known_words'),
    db.getAll('due_cards'),
    db.getAll('saved_sentences'),
  ]);

  const sentenceByLemma = new Map<string, SavedSentenceEntry>();
  for (const s of savedSentences) {
    if (s.deletedAt !== undefined && s.deletedAt !== null) continue;
    const k = `${s.targetLang}:${s.lemma}`;
    if (!sentenceByLemma.has(k)) {
      sentenceByLemma.set(k, s);
    }
  }

  const zhenzhuCards: ZhenzhuCardExport[] = dueCards.map((card) => {
    const linkedSentence = sentenceByLemma.get(card.key);
    return {
      term: card.lemma,
      reading: card.reading,
      meaning: card.gloss,
      sentence: linkedSentence?.targetSentence ?? '',
      targetLang: card.targetLang,
      fsrsCard: card.fsrsCard,
    };
  });

  // Include active saved sentences that don't yet have a due card
  const dueKeySet = new Set(dueCards.map((c) => c.key));
  for (const s of savedSentences) {
    if (s.deletedAt !== undefined && s.deletedAt !== null) continue;
    const k = `${s.targetLang}:${s.lemma}`;
    if (!dueKeySet.has(k)) {
      zhenzhuCards.push({
        term: s.lemma,
        reading: s.reading,
        meaning: s.gloss,
        sentence: s.targetSentence,
        targetLang: s.targetLang,
      });
    }
  }

  const payload: ExportBackupResult = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: sanitizeSettingsForBackup(settings),
    knownWords,
    dueCards,
    savedSentences,
    zhenzhuCards,
  };

  return JSON.stringify(payload, null, 2);
}

export interface ImportBackupResult {
  knownCount: number;
  dueCount: number;
  savedCount: number;
  settings: BackupSettings;
}

/**
 * Validates a backup JSON string with `zod` before atomically importing user stores into IndexedDB.
 */
export async function importUserBackupJson(
  db: InlayDB,
  jsonString: string,
): Promise<ImportBackupResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonString);
  } catch (err) {
    throw new InlayError('invalid_request', 'Backup file is not valid JSON.', {
      cause: err,
    });
  }

  const parsed = BackupPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InlayError(
      'invalid_request',
      'Backup file failed validation and was not imported.',
    );
  }

  const data = parsed.data;

  // Validate operational record integrity before opening the write transaction
  for (const kw of data.knownWords) {
    const trimmed = kw.lemma.trim();
    if (trimmed.length === 0 || kw.lemma !== trimmed || kw.key !== `${kw.targetLang}:${trimmed}`) {
      throw new InlayError('invalid_request', 'Invalid backup record format.');
    }
  }
  for (const dc of data.dueCards) {
    const trimmed = dc.lemma.trim();
    const parsedDueMs = Date.parse(dc.fsrsCard.due);
    if (
      trimmed.length === 0 ||
      dc.lemma !== trimmed ||
      dc.key !== `${dc.targetLang}:${trimmed}` ||
      !dc.fsrsCard.due.endsWith('Z') ||
      Number.isNaN(parsedDueMs) ||
      dc.dueAt !== parsedDueMs
    ) {
      throw new InlayError('invalid_request', 'Invalid backup record format.');
    }
  }

  await inTx(db, ['known_words', 'due_cards', 'saved_sentences'], async (tx) => {
    const knownStore = tx.objectStore('known_words');
    const dueStore = tx.objectStore('due_cards');
    const savedStore = tx.objectStore('saved_sentences');

    for (const kw of data.knownWords) {
      await knownStore.put(kw);
    }
    for (const dc of data.dueCards) {
      const existingDue = await dueStore.get(dc.key);
      if (existingDue && existingDue.fsrsCard.reps > dc.fsrsCard.reps) {
        // Preserve higher-reps local FSRS progress instead of downgrading from an older backup.
        continue;
      }
      await dueStore.put(dc);
    }
    for (const ss of data.savedSentences) {
      await savedStore.put(ss);
    }
  });

  return {
    knownCount: data.knownWords.length,
    dueCount: data.dueCards.length,
    savedCount: data.savedSentences.length,
    settings: data.settings,
  };
}
