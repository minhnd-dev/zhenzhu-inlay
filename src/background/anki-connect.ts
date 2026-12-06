import { z } from 'zod';
import {
  getPendingSyncItems,
  markSyncItemRetry,
  removeSyncItem,
  type InlayDB,
} from '../shared/db.js';
import { InlayError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import type { AnkiRating, TargetLang } from '../shared/types.js';
import { isAbortOrTimeoutError, type FetchLike } from './providers/http.js';

const ANKI_CONNECT_URL = 'http://127.0.0.1:8765';
const ANKI_CONNECT_TIMEOUT_MS = 3_000;
const ANKI_LOCALHOST_ORIGIN = 'http://127.0.0.1/*';

export interface AnkiConnectDeps {
  fetchFn?: FetchLike;
  hasPermission?: () => Promise<boolean>;
  nowFn?: () => number;
}

export interface PullAnkiVocabResult {
  knownLemmas: string[];
  dueLemmas: Array<{ lemma: string; ankiCardId: number; reading: string; gloss: string }>;
}

export interface PushQueuedAnkiResult {
  pushedNotes: number;
  deferredCount: number;
}

const AnkiConnectEnvelopeSchema = z.object({
  result: z.unknown(),
  error: z.string().nullable(),
});

const AnkiNoteFieldSchema = z.object({
  value: z.string(),
});

const AnkiNotesInfoItemSchema = z.object({
  noteId: z.number().int(),
  fields: z.record(z.string(), AnkiNoteFieldSchema),
});

const AnkiCardsInfoItemSchema = z.object({
  cardId: z.number().int(),
  note: z.number().int(),
  fields: z.record(z.string(), AnkiNoteFieldSchema),
});

const AddNotePayloadSchema = z.object({
  lemma: z.string().min(1),
  reading: z.string().default(''),
  gloss: z.string().default(''),
  sourceSentence: z.string().default(''),
  targetSentence: z.string().default(''),
  targetLang: z.enum(['zh', 'ja']).optional(),
});

const AnswerCardPayloadSchema = z.object({
  ankiCardId: z.number().int().positive(),
  rating: z.enum(['again', 'hard', 'good', 'easy']),
});

const ANKI_RATING_EASE: Record<AnkiRating, 1 | 2 | 3 | 4> = {
  again: 1,
  hard: 2,
  good: 3,
  easy: 4,
};

async function defaultHasPermission(): Promise<boolean> {
  if (typeof chrome !== 'undefined' && chrome.permissions?.contains) {
    return chrome.permissions.contains({ origins: [ANKI_LOCALHOST_ORIGIN] });
  }
  return false;
}

async function assertAnkiPermission(deps: AnkiConnectDeps): Promise<void> {
  const check = deps.hasPermission ?? defaultHasPermission;
  const granted = await check();
  if (!granted) {
    throw new InlayError(
      'forbidden',
      'AnkiConnect permission (http://127.0.0.1/*) is not granted. Enable AnkiConnect in Settings.',
    );
  }
}

async function invokeAnkiConnect<T>(
  action: string,
  params: Record<string, unknown>,
  resultSchema: z.ZodType<T>,
  deps: AnkiConnectDeps,
): Promise<T> {
  await assertAnkiPermission(deps);
  const fetchFn = deps.fetchFn ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(ANKI_CONNECT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, version: 6, params }),
      signal: AbortSignal.timeout(ANKI_CONNECT_TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn('anki_connect.unreachable', {
      action,
      timeout: isAbortOrTimeoutError(err),
    });
    throw new InlayError(
      'unavailable',
      'AnkiConnect is unreachable — your local data is safe.',
      { retryable: true, cause: err },
    );
  }

  if (!response.ok) {
    throw new InlayError(
      'unavailable',
      'AnkiConnect returned an unexpected status — your local data is safe.',
      { httpStatus: response.status, retryable: true },
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch (err) {
    throw new InlayError('unavailable', 'Invalid JSON from AnkiConnect.', { cause: err });
  }

  const envelope = AnkiConnectEnvelopeSchema.safeParse(rawJson);
  if (!envelope.success) {
    throw new InlayError('unavailable', 'AnkiConnect response envelope failed validation.');
  }

  if (envelope.data.error !== null) {
    if (/duplicate/i.test(envelope.data.error)) {
      throw new InlayError('conflict', 'Note already exists in Anki.', { retryable: false });
    }
    throw new InlayError('unavailable', 'AnkiConnect reported an error.', { retryable: true });
  }

  const parsedResult = resultSchema.safeParse(envelope.data.result);
  if (!parsedResult.success) {
    throw new InlayError('unavailable', 'AnkiConnect result failed schema validation.');
  }
  return parsedResult.data;
}

function stripHtml(raw: string): string {
  return raw.replace(/<[^>]*>/g, '').trim();
}

function extractFirstField(fields: Record<string, { value: string }>, candidates: readonly string[]): string {
  for (const name of candidates) {
    const exact = fields[name];
    if (exact && exact.value.trim()) {
      return stripHtml(exact.value);
    }
  }
  const firstEntry = Object.values(fields)[0];
  return firstEntry ? stripHtml(firstEntry.value) : '';
}

function escapeDeckQuery(deckName: string): string {
  return deckName.replace(/"/g, '\\"');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Pulls known and currently-due lemmas from an Anki deck via AnkiConnect (`http://127.0.0.1:8765`).
 */
export async function pullAnkiVocab(
  deckName: string,
  _targetLang: TargetLang,
  deps: AnkiConnectDeps = {},
): Promise<PullAnkiVocabResult> {
  const escapedDeck = escapeDeckQuery(deckName);
  const noteIds = await invokeAnkiConnect(
    'findNotes',
    { query: `deck:"${escapedDeck}"` },
    z.array(z.number().int()),
    deps,
  );

  const boundedNoteIds = noteIds.slice(0, 5_000);
  const knownSet = new Set<string>();

  for (let i = 0; i < boundedNoteIds.length; i += 200) {
    const chunk = boundedNoteIds.slice(i, i + 200);
    const notesInfo = await invokeAnkiConnect(
      'notesInfo',
      { notes: chunk },
      z.array(AnkiNotesInfoItemSchema),
      deps,
    );
    for (const note of notesInfo) {
      const lemma = extractFirstField(note.fields, ['Front', 'Word', 'Expression', 'Term', 'Hanzi']);
      if (lemma && lemma.length <= 128) {
        knownSet.add(lemma);
      }
    }
  }

  const dueCardIds = await invokeAnkiConnect(
    'findCards',
    { query: `deck:"${escapedDeck}" is:due` },
    z.array(z.number().int()),
    deps,
  );

  const boundedDueIds = dueCardIds.slice(0, 500);
  const dueLemmas: PullAnkiVocabResult['dueLemmas'] = [];
  const seenDue = new Set<string>();

  for (let i = 0; i < boundedDueIds.length; i += 200) {
    const chunk = boundedDueIds.slice(i, i + 200);
    const cardsInfo = await invokeAnkiConnect(
      'cardsInfo',
      { cards: chunk },
      z.array(AnkiCardsInfoItemSchema),
      deps,
    );
    for (const card of cardsInfo) {
      const lemma = extractFirstField(card.fields, ['Front', 'Word', 'Expression', 'Term', 'Hanzi']);
      if (!lemma || lemma.length > 128 || seenDue.has(lemma)) {
        continue;
      }
      seenDue.add(lemma);
      const reading = extractFirstField(card.fields, ['Reading', 'Pinyin', 'Furigana']);
      const gloss = extractFirstField(card.fields, ['Back', 'Meaning', 'Gloss']);
      dueLemmas.push({
        lemma,
        ankiCardId: card.cardId,
        reading: reading === lemma ? '' : reading,
        gloss: gloss === lemma ? '' : gloss,
      });
    }
  }

  return {
    knownLemmas: [...knownSet],
    dueLemmas,
  };
}

/**
 * Drains pending `sync_queue` items to AnkiConnect safely:
 * - Duplicate notes (`conflict`) are treated as already synced and removed from queue.
 * - Connection refused / timeout errors leave items safely in `sync_queue` with backoff.
 */
export async function pushQueuedAnkiItems(
  db: InlayDB,
  deckName: string,
  noteType: string,
  deps: AnkiConnectDeps = {},
): Promise<PushQueuedAnkiResult> {
  const nowFn = deps.nowFn ?? Date.now;
  const pending = await getPendingSyncItems(db, nowFn(), 50);
  if (pending.length === 0) {
    return { pushedNotes: 0, deferredCount: 0 };
  }

  let pushedNotes = 0;
  let deferredCount = 0;

  for (const item of pending) {
    if (item.target !== 'anki') {
      continue;
    }

    if (item.action === 'add_note') {
      const parsed = AddNotePayloadSchema.safeParse(item.payload);
      if (!parsed.success) {
        await removeSyncItem(db, item.id);
        continue;
      }
      const p = parsed.data;
      const backLines = [
        p.reading ? escapeHtml(p.reading) : '',
        p.gloss ? escapeHtml(p.gloss) : '',
        p.targetSentence ? escapeHtml(p.targetSentence) : '',
        p.sourceSentence ? escapeHtml(p.sourceSentence) : '',
      ].filter(Boolean);

      try {
        await invokeAnkiConnect(
          'addNote',
          {
            note: {
              deckName,
              modelName: noteType,
              fields: {
                Front: escapeHtml(p.lemma),
                Back: backLines.join('<br>'),
              },
              options: {
                allowDuplicate: false,
              },
              tags: ['inlay', p.targetLang ?? 'vocab'],
            },
          },
          z.number().int().nullable(),
          deps,
        );
        await removeSyncItem(db, item.id);
        pushedNotes += 1;
      } catch (err) {
        if (err instanceof InlayError && err.code === 'conflict') {
          await removeSyncItem(db, item.id);
          continue;
        }
        await markSyncItemRetry(db, item.id, nowFn());
        deferredCount += 1;
      }
    } else if (item.action === 'answer_card') {
      const parsed = AnswerCardPayloadSchema.safeParse(item.payload);
      if (!parsed.success) {
        await removeSyncItem(db, item.id);
        continue;
      }

      try {
        await invokeAnkiConnect(
          'answerCards',
          {
            answers: [
              {
                cardId: parsed.data.ankiCardId,
                ease: ANKI_RATING_EASE[parsed.data.rating],
              },
            ],
          },
          z.array(z.boolean()),
          deps,
        );
        await removeSyncItem(db, item.id);
        pushedNotes += 1;
      } catch {
        await markSyncItemRetry(db, item.id, nowFn());
        deferredCount += 1;
      }
    }
  }

  return { pushedNotes, deferredCount };
}
