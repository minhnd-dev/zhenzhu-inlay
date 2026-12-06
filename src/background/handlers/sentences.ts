import { createInitialFsrsCard } from '../../core/fsrs.js';
import { restoreSavedSentence, saveSentenceIdempotent, softDeleteSavedSentence } from '../../shared/db.js';
import {
  type ExtensionResponse
} from '../../shared/types.js';
import {
  pushQueuedAnkiItems
} from '../anki-connect.js';
import { type HandlerContext, type MessageOf } from './context.js';

export async function handleSaveSentence(
  msg: MessageOf<'SAVE_SENTENCE'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, settings, nowFn, ankiDeps } = ctx;
  const shouldEnqueue = msg.payload.enqueueAnki ?? settings.ankiConnectEnabled;
  const createdAt = nowFn();
  const saved = await saveSentenceIdempotent(db, {
    targetLang: msg.payload.targetLang,
    lemma: msg.payload.lemma,
    reading: msg.payload.reading,
    gloss: msg.payload.gloss,
    sourceSentence: msg.payload.sourceSentence,
    targetSentence: msg.payload.targetSentence,
    pageHost: msg.payload.pageHost,
    enqueueAnki: shouldEnqueue,
    createdAt,
    newStudyCard: createInitialFsrsCard(new Date(createdAt)),
  });

  let syncStatus: 'synced' | 'queued' | 'local_only' = 'local_only';
  if (shouldEnqueue) {
    if (settings.ankiConnectEnabled) {
      try {
        const pushRes = await pushQueuedAnkiItems(
          db,
          settings.ankiDeckName,
          settings.ankiNoteType,
          ankiDeps,
        );
        syncStatus = pushRes.deferredCount === 0 ? 'synced' : 'queued';
      } catch {
        syncStatus = 'queued';
      }
    } else {
      syncStatus = 'queued';
    }
  }

  return {
    ok: true,
    type: 'SAVE_SENTENCE',
    data: {
      savedId: saved.entry.id,
      syncStatus,
    },
  };
}

export async function handleSoftDeleteSentence(
  msg: MessageOf<'SOFT_DELETE_SENTENCE'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  const deleted = await softDeleteSavedSentence(db, msg.payload.id, nowFn());
  return {
    ok: true,
    type: 'SOFT_DELETE_SENTENCE',
    data: {
      deleted,
      id: msg.payload.id,
    },
  };
}

export async function handleRestoreSentence(
  msg: MessageOf<'RESTORE_SENTENCE'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db } = ctx;
  const restored = await restoreSavedSentence(db, msg.payload.id);
  return {
    ok: true,
    type: 'RESTORE_SENTENCE',
    data: {
      restored,
      id: msg.payload.id,
    },
  };
}
