import { type LearnerWords } from '../core/span-selection.js';
import { getCoreLexicon } from '../shared/presets.js';
import { type ExtensionResponseDataByType, type TargetLang } from '../shared/types.js';
import { type HandlerContext, type MessageOf } from './handlers/context.js';

export type ViewportPayload = MessageOf<'PROCESS_VIEWPORT'>['payload'];
export type ViewportResult = ExtensionResponseDataByType['PROCESS_VIEWPORT'];

/** What every viewport mode needs: the handler context plus what the learner knows right now. */
export interface ViewportContext extends HandlerContext {
  learner: LearnerWords;
}

/** Most due words named in a prompt so the model can work them in. */
const MAX_DUE_HINTS = 10;

/** The soonest-due words, for prompts that can steer toward review words. */
export function dueHintLemmas(learner: LearnerWords): string[] {
  return Array.from(learner.dueCards.values())
    .sort((a, b) => a.dueAt - b.dueAt)
    .slice(0, MAX_DUE_HINTS)
    .map((card) => card.lemma);
}

export function coreLexiconLemmas(targetLang: TargetLang): Set<string> {
  return new Set(getCoreLexicon(targetLang).map((entry) => entry.lemma));
}
