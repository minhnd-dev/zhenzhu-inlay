import { maxTargetBandForLevel, type LearnerWords } from '../../core/span-selection.js';
import { getDueCards, getExplicitKnownWordsSet, getKnownWordsSet } from '../../shared/db.js';
import { getPresetBands } from '../../shared/presets.js';
import { type DueCardEntry, type ExtensionResponse } from '../../shared/types.js';
import { processSentenceParagraphViewport } from '../viewport-sentence.js';
import { processWordPhraseViewport } from '../viewport-word.js';
import { type HandlerContext, type MessageOf } from './context.js';

export async function handleProcessViewport(
  msg: MessageOf<'PROCESS_VIEWPORT'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { payload } = msg;
  const { db } = ctx;
  const nowMs = ctx.nowFn();
  const isWordOrPhrase = payload.depth <= 2;

  // Word and Phrase modes also need every personal card (for the lexicon), so read them all once
  // and derive the due ones; Sentence and Paragraph modes only read the due ones.
  const [allKnown, explicitKnown, cards] = await Promise.all([
    getKnownWordsSet(db, payload.targetLang),
    isWordOrPhrase
      ? getExplicitKnownWordsSet(db, payload.targetLang)
      : Promise.resolve(new Set<string>()),
    getDueCards(db, payload.targetLang, isWordOrPhrase ? Infinity : nowMs),
  ]);
  const dueList: DueCardEntry[] = isWordOrPhrase ? cards.filter((c) => c.dueAt <= nowMs) : cards;
  const learner: LearnerWords = {
    allKnown,
    explicitKnown,
    dueCards: new Map(dueList.map((card) => [card.lemma, card])),
    maxTargetBand: maxTargetBandForLevel(
      payload.targetLang,
      payload.level,
      getPresetBands(payload.targetLang),
      allKnown,
    ),
  };
  const viewportCtx = { ...ctx, learner };

  const data = isWordOrPhrase
    ? await processWordPhraseViewport(payload, viewportCtx, cards)
    : await processSentenceParagraphViewport(payload, viewportCtx);
  return { ok: true, type: 'PROCESS_VIEWPORT', data };
}
