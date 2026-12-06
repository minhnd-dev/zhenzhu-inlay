import { createInitialFsrsCard } from '../../core/fsrs.js';
import {
  addKnownWordsBulk, mergeDueCard
} from '../../shared/db.js';
import {
  type ExtensionResponse
} from '../../shared/types.js';
import {
  pullAnkiVocab,
  pushQueuedAnkiItems
} from '../anki-connect.js';
import { type HandlerContext, type MessageOf } from './context.js';

export async function handleSyncAnki(
  msg: MessageOf<'SYNC_ANKI'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, settings, nowFn, ankiDeps } = ctx;
  let pulledKnown = 0;
  let pulledDue = 0;
  let pushedNotes = 0;

  if (msg.payload.direction === 'pull' || msg.payload.direction === 'both') {
    const pulled = await pullAnkiVocab(
      settings.ankiDeckName,
      settings.targetLang,
      ankiDeps,
    );
    if (pulled.knownLemmas.length > 0) {
      pulledKnown = await addKnownWordsBulk(
        db,
        pulled.knownLemmas.map((lemma) => ({
          targetLang: settings.targetLang,
          lemma,
          source: 'anki',
          addedAt: nowFn(),
        })),
      );
    }

    const nowDate = new Date(nowFn());
    for (const dueItem of pulled.dueLemmas) {
      await mergeDueCard(db, {
        targetLang: settings.targetLang,
        lemma: dueItem.lemma,
        merge: (existing) => ({
          reading: dueItem.reading || existing?.reading || '',
          gloss: dueItem.gloss || existing?.gloss || '',
          fsrsCard: existing?.fsrsCard ?? createInitialFsrsCard(nowDate),
          source: 'anki',
          ankiCardId: dueItem.ankiCardId,
          updatedAt: nowFn(),
        }),
      });
      pulledDue += 1;
    }
  }

  if (msg.payload.direction === 'push' || msg.payload.direction === 'both') {
    const pushRes = await pushQueuedAnkiItems(
      db,
      settings.ankiDeckName,
      settings.ankiNoteType,
      ankiDeps,
    );
    pushedNotes = pushRes.pushedNotes;
  }

  return {
    ok: true,
    type: 'SYNC_ANKI',
    data: { pulledKnown, pulledDue, pushedNotes },
  };
}
