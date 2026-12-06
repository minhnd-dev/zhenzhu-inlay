import { createInitialFsrsCard, scheduleFsrsRating } from '../../core/fsrs.js';
import { parseVocabImport } from '../../core/vocab-import.js';
import {
  getDueCards,
  getKnownWordsSet,
  importKnownAndDueAtomic,
  listKnownWords,
  listStudyCards,
  markWordKnownAtomic,
  querySavedSentences,
  rateDueCardAtomic,
  removeDueCard,
  removeKnownWord,
  replacePresetKnownWords,
  restoreStudyCardAtomic,
  mergeDueCard,
  type DueCardMerge
} from '../../shared/db.js';
import { InlayError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { getPresetLemmasUpToLevel } from '../../shared/presets.js';
import {
  saveSettings
} from '../../shared/settings.js';
import { type ExtensionResponse } from '../../shared/types.js';
import {
  pushQueuedAnkiItems
} from '../anki-connect.js';
import { type HandlerContext, type MessageOf } from './context.js';

export async function handleMarkKnown(
  msg: MessageOf<'MARK_KNOWN'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  const now = nowFn();
  const { entry, removedDueCard } = await markWordKnownAtomic(db, {
    targetLang: msg.payload.targetLang,
    lemma: msg.payload.lemma,
    source: 'manual',
    addedAt: now,
  });
  const [knownSet, dueNowList, allStudyCards] = await Promise.all([
    getKnownWordsSet(db, msg.payload.targetLang),
    getDueCards(db, msg.payload.targetLang, now),
    getDueCards(db, msg.payload.targetLang, Infinity),
  ]);
  return {
    ok: true,
    type: 'MARK_KNOWN',
    data: {
      knownCount: knownSet.size,
      dueCount: dueNowList.length,
      studyCount: allStudyCards.length,
      key: entry.key,
      ...(removedDueCard !== undefined ? { removedDueCard } : {}),
    },
  };
}

export async function handleRateDueWord(
  msg: MessageOf<'RATE_DUE_WORD'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, settings, nowFn, ankiDeps } = ctx;
  const nowMs = nowFn();
  const nowDate = new Date(nowMs);
  const { updatedCard, queuedSyncItemId } = await rateDueCardAtomic(db, {
    targetLang: msg.payload.targetLang,
    lemma: msg.payload.lemma,
    rating: msg.payload.rating,
    ...(msg.payload.reading !== undefined ? { reading: msg.payload.reading } : {}),
    ...(msg.payload.gloss !== undefined ? { gloss: msg.payload.gloss } : {}),
    schedule: (existing) =>
      scheduleFsrsRating(existing ?? createInitialFsrsCard(nowDate), msg.payload.rating, nowDate),
    queueAnkiAnswer: settings.ankiConnectEnabled,
    nowMs,
  });

  // The rating is committed locally first; pushing to Anki is best effort and the queued item
  // retries later when Anki is closed.
  let syncStatus: 'synced' | 'queued' | 'local_only' = 'local_only';
  if (queuedSyncItemId !== undefined) {
    try {
      const pushRes = await pushQueuedAnkiItems(
        db,
        settings.ankiDeckName,
        settings.ankiNoteType,
        ankiDeps,
      );
      syncStatus = pushRes.deferredCount === 0 ? 'synced' : 'queued';
    } catch (err) {
      // Not an error for the user: the answer stays queued and is retried on the next sync.
      logger.warn('rate_due_word.anki_push_failed', {
        code: err instanceof InlayError ? err.code : 'unknown',
      });
      syncStatus = 'queued';
    }
  }

  return {
    ok: true,
    type: 'RATE_DUE_WORD',
    data: {
      updatedCard,
      syncStatus,
    },
  };
}

export async function handleImportVocab(
  msg: MessageOf<'IMPORT_VOCAB'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  const importTarget = msg.payload.importTarget ?? 'known';
  const importedAt = nowFn();
  const parsed = parseVocabImport(
    msg.payload.format,
    msg.payload.content,
    msg.payload.targetLang,
    importTarget,
    new Date(importedAt),
  );

  const knownInputs =
    importTarget === 'study'
      ? []
      : parsed.knownWords.map((lemma) => ({
          targetLang: msg.payload.targetLang,
          lemma,
          source: (msg.payload.format === 'zhenzhu_json' ? 'zhenzhu' : 'manual') as
            | 'zhenzhu'
            | 'manual',
          addedAt: importedAt,
        }));

  // Merged with what is stored at write time: an import never rolls back review progress made
  // since the file was exported, and keeps the stored text and Anki link where the file has none.
  const dueChanges = parsed.dueCards.map(
    (card): DueCardMerge => ({
      targetLang: msg.payload.targetLang,
      lemma: card.lemma,
      merge: (existing) => ({
        reading: card.reading || existing?.reading || '',
        gloss: card.gloss || existing?.gloss || '',
        fsrsCard:
          existing && existing.fsrsCard.reps > card.fsrsCard.reps ? existing.fsrsCard : card.fsrsCard,
        source:
          msg.payload.format === 'zhenzhu_json' ? 'zhenzhu' : (existing?.source ?? 'local'),
        ...(existing?.ankiCardId !== undefined ? { ankiCardId: existing.ankiCardId } : {}),
        updatedAt: importedAt,
      }),
    }),
  );

  const importResult = await importKnownAndDueAtomic(db, knownInputs, dueChanges);

  return {
    ok: true,
    type: 'IMPORT_VOCAB',
    data: {
      imported: importResult.totalImported,
      skipped: parsed.skipped,
    },
  };
}

export async function handleApplyLevelPreset(
  msg: MessageOf<'APPLY_LEVEL_PRESET'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, deps, nowFn } = ctx;
  const lemmas = getPresetLemmasUpToLevel(msg.payload.targetLang, msg.payload.level);
  const appliedCount = await replacePresetKnownWords(
    db,
    msg.payload.targetLang,
    lemmas,
    nowFn(),
  );
  await saveSettings(
    { targetLang: msg.payload.targetLang, level: msg.payload.level },
    deps.storage,
  );
  const knownSet = await getKnownWordsSet(db, msg.payload.targetLang);
  return {
    ok: true,
    type: 'APPLY_LEVEL_PRESET',
    data: {
      appliedCount,
      knownCount: knownSet.size,
    },
  };
}

export async function handleListVocabItems(
  msg: MessageOf<'LIST_VOCAB_ITEMS'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  if (msg.payload.kind === 'study') {
    const res = await listStudyCards(db, {
      targetLang: msg.payload.targetLang,
      ...(msg.payload.query !== undefined ? { query: msg.payload.query } : {}),
      ...(msg.payload.limit !== undefined ? { limit: msg.payload.limit } : {}),
      ...(msg.payload.offset !== undefined ? { offset: msg.payload.offset } : {}),
      nowMs: nowFn(),
    });
    return {
      ok: true,
      type: 'LIST_VOCAB_ITEMS',
      data: {
        kind: 'study',
        ...res,
      },
    };
  }

  if (msg.payload.kind === 'known') {
    const res = await listKnownWords(db, {
      targetLang: msg.payload.targetLang,
      ...(msg.payload.sourceFilter !== undefined
        ? { sourceFilter: msg.payload.sourceFilter }
        : {}),
      ...(msg.payload.query !== undefined ? { query: msg.payload.query } : {}),
      ...(msg.payload.limit !== undefined ? { limit: msg.payload.limit } : {}),
      ...(msg.payload.offset !== undefined ? { offset: msg.payload.offset } : {}),
    });
    return {
      ok: true,
      type: 'LIST_VOCAB_ITEMS',
      data: {
        kind: 'known',
        ...res,
      },
    };
  }

  const res = await querySavedSentences(db, {
    targetLang: msg.payload.targetLang,
    ...(msg.payload.query !== undefined ? { query: msg.payload.query } : {}),
    ...(msg.payload.limit !== undefined ? { limit: msg.payload.limit } : {}),
    ...(msg.payload.offset !== undefined ? { offset: msg.payload.offset } : {}),
  });
  return {
    ok: true,
    type: 'LIST_VOCAB_ITEMS',
    data: {
      kind: 'saved',
      ...res,
    },
  };
}

export async function handleRemoveKnownWord(
  msg: MessageOf<'REMOVE_KNOWN_WORD'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db } = ctx;
  await removeKnownWord(db, msg.payload.targetLang, msg.payload.lemma);
  const knownSet = await getKnownWordsSet(db, msg.payload.targetLang);
  return {
    ok: true,
    type: 'REMOVE_KNOWN_WORD',
    data: {
      removed: true,
      knownCount: knownSet.size,
    },
  };
}

export async function handleRemoveDueCard(
  msg: MessageOf<'REMOVE_DUE_CARD'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  const removed = await removeDueCard(db, msg.payload.targetLang, msg.payload.lemma);
  const dueList = await getDueCards(db, msg.payload.targetLang, nowFn());
  return {
    ok: true,
    type: 'REMOVE_DUE_CARD',
    data: {
      removed,
      dueCount: dueList.length,
    },
  };
}

export async function handleAddStudyWord(
  msg: MessageOf<'ADD_STUDY_WORD'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  const now = nowFn();
  const card = await mergeDueCard(db, {
    targetLang: msg.payload.targetLang,
    lemma: msg.payload.lemma,
    merge: (existing) => ({
      reading: msg.payload.reading?.trim() || existing?.reading || '',
      gloss: msg.payload.gloss.trim(),
      fsrsCard: existing?.fsrsCard ?? createInitialFsrsCard(new Date(now)),
      source: existing?.source ?? 'local',
      ...(existing?.ankiCardId !== undefined ? { ankiCardId: existing.ankiCardId } : {}),
      updatedAt: now,
    }),
  });
  const dueList = await getDueCards(db, msg.payload.targetLang, now);
  return {
    ok: true,
    type: 'ADD_STUDY_WORD',
    data: {
      card,
      dueCount: dueList.length,
    },
  };
}

export async function handleRestoreStudyCard(
  msg: MessageOf<'RESTORE_STUDY_CARD'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, nowFn } = ctx;
  const now = nowFn();
  const restored = await restoreStudyCardAtomic(db, msg.payload.card, {
    removeManualKnown: msg.payload.removeManualKnown ?? false,
  });
  const [knownSet, dueNowList, allStudyCards] = await Promise.all([
    getKnownWordsSet(db, restored.targetLang),
    getDueCards(db, restored.targetLang, now),
    getDueCards(db, restored.targetLang, Infinity),
  ]);
  return {
    ok: true,
    type: 'RESTORE_STUDY_CARD',
    data: {
      card: restored,
      knownCount: knownSet.size,
      dueCount: dueNowList.length,
      studyCount: allStudyCards.length,
    },
  };
}
