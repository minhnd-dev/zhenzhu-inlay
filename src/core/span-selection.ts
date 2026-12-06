import { assertInvariant } from '../shared/errors.js';
import { getProficiencyLevels } from '../shared/languages.js';
import type {
  DueCardEntry,
  NativeLang,
  ProficiencyLevel,
  SourceLang,
  SpanReplacement,
  TargetLang,
} from '../shared/types.js';
import type { CandidateWordMatch } from './zh-segmenter.js';

/** Most ambiguous words per block sent for word sense decisions (each one costs tokens). */
export const MAX_AMBIGUOUS_SPANS_PER_BLOCK = 6;
/** Of those, most that are not due for review. */
const MAX_NON_DUE_AMBIGUOUS_SPANS_PER_BLOCK = 4;
/** Inline replacements closer than this read as a wall of target-language text. */
const MIN_SPAN_GAP_CHARS = 8;

/**
 * Very common words that are not worth reinforcing once the user knows them from a level preset.
 */
const REINFORCEMENT_GLUE_WORDS: ReadonlySet<string> = new Set([
  '我', '你', '他', '她', '它', '的', '了', '是', '不', '一',
  '在', '有', '这', '那', '和', '人', '上', '下', '大', '小',
  // High-frequency Japanese function/glue words
  'これ', 'それ', 'あれ', 'ここ', 'そこ', '私', 'あなた', '彼', '彼女',
  '事', '物', '何', '誰', 'いつ', 'どこ', 'する', 'いる', 'ある',
  'なる', '言う', '思う', '行く', '来る', '見る', 'いい', 'よい', 'ない',
  '大きい', '小さい',
]);

export function isReinforcementGlueWord(lemma: string): boolean {
  return REINFORCEMENT_GLUE_WORDS.has(lemma);
}

/** What the learner knows and is studying; decides which words are worth showing. */
export interface LearnerWords {
  /** Every known word, level presets included. */
  allKnown: ReadonlySet<string>;
  /** Words the user marked known themselves (no presets). */
  explicitKnown: ReadonlySet<string>;
  dueCards: ReadonlyMap<string, DueCardEntry>;
  /** Inclusive upper level index in the target pack (`i+1` cap); absent means every band. */
  maxTargetBand?: number | undefined;
}

/** Share of a band's words a learner must know before the next band opens. */
const BAND_FINISHED_SHARE = 0.8;

/** Index of the first band the learner has not mostly learned; `bands.length` when all are. */
export function firstUnfinishedBand(
  bands: readonly (readonly string[])[],
  known: ReadonlySet<string>,
): number {
  for (let i = 0; i < bands.length; i += 1) {
    const band = bands[i]!;
    let knownCount = 0;
    for (const lemma of band) {
      if (known.has(lemma)) knownCount += 1;
    }
    if (knownCount < band.length * BAND_FINISHED_SHARE) {
      return i;
    }
  }
  return bands.length;
}

/**
 * Computes the inclusive `i+1` pack band index for a target language and proficiency level.
 * The level sets the floor (a beginner starts at the first band); once the learner knows most of
 * a band the next one opens, so finishing a band never leaves them with nothing new to see.
 * Manual learners curate their own known words, so no level says where their `i+1` is and every
 * band stays open.
 */
export function maxTargetBandForLevel(
  targetLang: TargetLang,
  level: ProficiencyLevel,
  bands: readonly (readonly string[])[],
  known: ReadonlySet<string>,
): number | undefined {
  if (level === 'none') {
    return undefined;
  }
  const levels = getProficiencyLevels(targetLang);
  const idx = levels.findIndex((entry) => entry.value === level);
  const levelCap = level === 'beginner' || idx < 0 ? 0 : Math.min(levels.length - 1, idx + 1);
  const progressCap = Math.min(levels.length - 1, firstUnfinishedBand(bands, known));
  return Math.max(levelCap, progressCap);
}

export interface SelectionOptions {
  pageLang: SourceLang;
  densityPercent: number;
  confidenceThreshold: number;
}

/** A word sense decision for one span (from Gemini Decisions, the cloud, or the user's LLM). */
export interface SenseDecision {
  spanId: string;
  status: 'replace' | 'skip';
  chosenSenseId?: string;
  confidence: number;
}

/**
 * How much showing a word helps: 1 = due for review, 2 = new to the learner, 3 = known only from a
 * level preset (reinforcement). Null means never show it: the user marked it known, or it is a
 * glue word they already know.
 */
export type LemmaTier = 1 | 2 | 3;

export function lemmaTier(lemma: string, learner: LearnerWords): LemmaTier | null {
  if (learner.dueCards.has(lemma)) {
    return 1;
  }
  if (learner.explicitKnown.has(lemma)) {
    return null;
  }
  if (!learner.allKnown.has(lemma)) {
    return 2;
  }
  return REINFORCEMENT_GLUE_WORDS.has(lemma) ? null : 3;
}

/** Approximate token count times the density setting; always at least one span. */
export function computeMaxByDensity(
  blockText: string,
  pageLang: SourceLang,
  densityPercent: number,
): number {
  const approxTokens =
    pageLang === 'zh' || pageLang === 'ja'
      ? Math.max(1, Math.floor(blockText.trim().length / 2))
      : Math.max(1, blockText.trim().split(/\s+/).length);
  return Math.max(1, Math.floor((approxTokens * densityPercent) / 100));
}

export function spansTooClose(
  a: { start: number; end: number },
  b: { start: number; end: number },
  minGapChars: number = MIN_SPAN_GAP_CHARS,
): boolean {
  return a.start < b.end + minGapChars && a.end + minGapChars > b.start;
}

function resolveEntryGloss(
  entry: CandidateWordMatch['entry'],
  senseGloss: string | undefined,
  nativeLang: NativeLang,
): string {
  const mappedGloss = entry.glosses?.[nativeLang]?.trim();
  if (mappedGloss) {
    return mappedGloss;
  }
  if (!entry.id.startsWith('personal:') && entry.glossVi && entry.glossEn) {
    if (nativeLang === 'vi') {
      return entry.glossVi || entry.glossEn;
    }
    return senseGloss ?? entry.glossEn;
  }
  return senseGloss ?? (nativeLang === 'vi' ? entry.glossVi || entry.glossEn : entry.glossEn);
}

/**
 * Turns a lexicon match into an inline replacement. Monosemous matches resolve locally; ambiguous
 * ones need a 'replace' decision naming one of the entry's matching senses.
 */
export function resolveSpanFromMatch(
  match: CandidateWordMatch,
  decision: SenseDecision | undefined,
  dueCards: ReadonlyMap<string, DueCardEntry>,
  nativeLang: NativeLang,
): SpanReplacement | null {
  if (!match.isAmbiguous) {
    const primarySense = match.entry.senses.find((s) => s.isMatch) ?? match.entry.senses[0];
    const resolvedLemma = primarySense?.targetText ?? match.entry.lemma;
    assertInvariant(resolvedLemma.trim().length > 0, 'Resolved span lemma must be non-empty');
    const dueCard = dueCards.get(resolvedLemma);
    return {
      spanId: match.spanId,
      start: match.start,
      end: match.end,
      matchedText: match.matchedText,
      lemma: resolvedLemma,
      isDue: dueCard !== undefined,
      ...(dueCard ? { fsrsCard: dueCard.fsrsCard } : {}),
      replacementText: resolvedLemma,
      reading: primarySense?.reading ?? match.entry.reading,
      gloss: resolveEntryGloss(match.entry, primarySense?.gloss, nativeLang),
      confidence: 1,
      usedAi: false,
    };
  }

  if (!decision || decision.status === 'skip' || !decision.chosenSenseId) {
    return null;
  }
  const chosenSense = match.entry.senses.find((s) => s.id === decision.chosenSenseId);
  if (!chosenSense || !chosenSense.isMatch) {
    return null;
  }
  const resolvedLemma = chosenSense.targetText ?? match.entry.lemma;
  assertInvariant(resolvedLemma.trim().length > 0, 'Resolved span lemma must be non-empty');
  const dueCard = dueCards.get(resolvedLemma);
  return {
    spanId: match.spanId,
    start: match.start,
    end: match.end,
    matchedText: match.matchedText,
    lemma: resolvedLemma,
    isDue: dueCard !== undefined,
    ...(dueCard ? { fsrsCard: dueCard.fsrsCard } : {}),
    replacementText: resolvedLemma,
    reading: chosenSense.reading ?? match.entry.reading,
    gloss: resolveEntryGloss(match.entry, chosenSense.gloss, nativeLang),
    confidence: decision.confidence,
    usedAi: true,
  };
}

/**
 * Re-applies the learner's current state to stored replacements: drops words they have since
 * marked known (unless due) and refreshes the due flag and card.
 */
export function refreshReplacementsWithDueAndKnown(
  replacements: readonly SpanReplacement[],
  learner: LearnerWords,
): SpanReplacement[] {
  const out: SpanReplacement[] = [];
  for (const r of replacements) {
    const dueCard = learner.dueCards.get(r.lemma);
    if (learner.explicitKnown.has(r.lemma) && !dueCard) {
      continue;
    }
    const next: SpanReplacement = { ...r, isDue: dueCard !== undefined };
    if (dueCard) {
      next.fsrsCard = dueCard.fsrsCard;
    } else {
      delete next.fsrsCard;
    }
    out.push(next);
  }
  return out;
}

/**
 * Picks the replacements to show: confident enough, worth showing, best tier first, then most
 * confident, within the density budget and never too close together. Returned in text order.
 */
export function selectNonAdjacentSpans(
  candidates: readonly SpanReplacement[],
  blockText: string,
  options: SelectionOptions,
  learner: LearnerWords,
): SpanReplacement[] {
  const ranked: Array<{ span: SpanReplacement; tier: LemmaTier }> = [];
  for (const span of candidates) {
    if (span.confidence < options.confidenceThreshold) continue;
    const tier = lemmaTier(span.lemma, learner);
    if (tier !== null) ranked.push({ span, tier });
  }
  if (ranked.length === 0) {
    return [];
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.span.confidence !== a.span.confidence) return b.span.confidence - a.span.confidence;
    return a.span.start - b.span.start;
  });

  const maxByDensity = computeMaxByDensity(blockText, options.pageLang, options.densityPercent);
  const selected: SpanReplacement[] = [];
  for (const { span } of ranked) {
    if (selected.length >= maxByDensity) break;
    if (!selected.some((existing) => spansTooClose(span, existing))) {
      selected.push(span);
    }
  }
  return selected.sort((a, b) => a.start - b.start);
}

/**
 * Returns sorted unique candidate target lemmas across active (`isMatch`) senses of a match.
 */
export function eligibleTargetLemmas(match: CandidateWordMatch): string[] {
  const targets = new Set<string>();
  for (const sense of match.entry.senses) {
    if (!sense.isMatch) continue;
    const target = sense.targetText ?? match.entry.lemma;
    if (target) targets.add(target);
  }
  if (targets.size === 0 && match.entry.lemma) {
    targets.add(match.entry.lemma);
  }
  return [...targets].sort();
}

function matchTier(match: CandidateWordMatch, learner: LearnerWords): LemmaTier | null {
  let best: LemmaTier | null = null;
  for (const target of eligibleTargetLemmas(match)) {
    const t = lemmaTier(target, learner);
    if (t !== null && (best === null || t < best)) {
      best = t;
    }
  }
  return best;
}

/**
 * Chooses which ambiguous words to pay to disambiguate: every due word first (up to the block
 * cap), then a few new or reinforcement words if the density budget still has room. Words that
 * would sit too close to already chosen spans are only taken once nothing better is left.
 */
export function selectBoundedAmbiguousSpans(
  ambiguousCandidates: readonly CandidateWordMatch[],
  localHighValueSelected: readonly SpanReplacement[],
  maxByDensity: number,
  learner: LearnerWords,
): CandidateWordMatch[] {
  const byTier: Record<LemmaTier, CandidateWordMatch[]> = { 1: [], 2: [], 3: [] };
  for (const match of ambiguousCandidates) {
    const tier = matchTier(match, learner);
    if (tier !== null) byTier[tier].push(match);
  }
  for (const list of Object.values(byTier)) {
    list.sort((a, b) => a.start - b.start);
  }

  const picked: CandidateWordMatch[] = [];
  const pickFromList = (list: readonly CandidateWordMatch[], limit: number): void => {
    const pickedIds = new Set<string>();
    let added = 0;
    const canAdd = (): boolean => picked.length < MAX_AMBIGUOUS_SPANS_PER_BLOCK && added < limit;
    const take = (cand: CandidateWordMatch): void => {
      picked.push(cand);
      pickedIds.add(cand.spanId);
      added += 1;
    };
    // Well-spaced candidates first, then fill any remaining slots with the rest.
    for (const cand of list) {
      if (!canAdd()) return;
      const crowded =
        localHighValueSelected.some((s) => spansTooClose(cand, s)) ||
        picked.some((p) => spansTooClose(cand, p));
      if (!crowded) take(cand);
    }
    for (const cand of list) {
      if (!canAdd()) return;
      if (!pickedIds.has(cand.spanId)) take(cand);
    }
  };

  pickFromList(byTier[1], MAX_AMBIGUOUS_SPANS_PER_BLOCK);

  const remainingTotal = MAX_AMBIGUOUS_SPANS_PER_BLOCK - picked.length;
  const remainingSlots = maxByDensity - localHighValueSelected.length;
  if (remainingTotal <= 0 || remainingSlots <= 0) {
    return picked;
  }

  const nonDueCap = Math.min(
    MAX_NON_DUE_AMBIGUOUS_SPANS_PER_BLOCK,
    Math.max(2, remainingSlots + 1),
    remainingTotal,
  );
  const beforeNonDue = picked.length;
  pickFromList(byTier[2], nonDueCap);
  const nonDueRemaining = nonDueCap - (picked.length - beforeNonDue);
  if (nonDueRemaining > 0) {
    pickFromList(byTier[3], nonDueRemaining);
  }
  return picked;
}

export interface WordBlockPlan {
  /**
   * Matches kept in the cache: every monosemous one (free to resolve, so unmarking a word brings it
   * back on a cache hit) and the ambiguous ones worth showing.
   */
  matchesToStore: CandidateWordMatch[];
  /** Ambiguous matches to send for word sense decisions. */
  ambiguousToResolve: CandidateWordMatch[];
  /** The block already has enough free spans, so word sense decisions were skipped on purpose. */
  skippedWsdByGate: boolean;
}

/**
 * Decides, for one block, which ambiguous words are worth a paid word sense decision. Monosemous
 * matches are resolved locally first; if they already fill the density budget with valuable words
 * and nothing ambiguous is due, the paid call is skipped.
 */
export function planWordBlock(
  rawMatches: readonly CandidateWordMatch[],
  blockText: string,
  options: SelectionOptions,
  learner: LearnerWords,
  nativeLang: NativeLang,
): WordBlockPlan {
  const isWorthShowing = (m: CandidateWordMatch): boolean => matchTier(m, learner) !== null;
  const matchesToStore = rawMatches.filter((m) => !m.isAmbiguous || isWorthShowing(m));
  const eligible = rawMatches.filter(isWorthShowing);
  const ambiguous = eligible.filter((m) => m.isAmbiguous);

  const localResolved: SpanReplacement[] = [];
  for (const m of eligible) {
    if (m.isAmbiguous) continue;
    const span = resolveSpanFromMatch(m, undefined, learner.dueCards, nativeLang);
    if (span) localResolved.push(span);
  }
  const localSelected = selectNonAdjacentSpans(localResolved, blockText, options, learner);
  const maxByDensity = computeMaxByDensity(blockText, options.pageLang, options.densityPercent);
  const localHighValue = localSelected.filter((s) => s.isDue || !learner.allKnown.has(s.lemma));

  const anyDueAmbiguous = ambiguous.some((m) =>
    eligibleTargetLemmas(m).some((t) => learner.dueCards.has(t)),
  );
  const anyNewAmbiguous = ambiguous.some((m) =>
    eligibleTargetLemmas(m).some((t) => !learner.allKnown.has(t)),
  );
  const skippedWsdByGate =
    ambiguous.length > 0 &&
    !anyDueAmbiguous &&
    (localHighValue.length >= maxByDensity ||
      (!anyNewAmbiguous && localSelected.length >= maxByDensity));

  const ambiguousToResolve = skippedWsdByGate
    ? []
    : selectBoundedAmbiguousSpans(ambiguous, localHighValue, maxByDensity, learner);

  return {
    matchesToStore,
    ambiguousToResolve,
    skippedWsdByGate,
  };
}

/** Resolves a block's stored matches with the decisions received, then picks what to show. */
export function assembleWordSpans(
  matches: readonly CandidateWordMatch[],
  decisions: ReadonlyMap<string, SenseDecision>,
  blockText: string,
  options: SelectionOptions,
  learner: LearnerWords,
  nativeLang: NativeLang,
): { resolved: SpanReplacement[]; selected: SpanReplacement[] } {
  const resolved: SpanReplacement[] = [];
  for (const match of matches) {
    const span = resolveSpanFromMatch(match, decisions.get(match.spanId), learner.dueCards, nativeLang);
    if (span) resolved.push(span);
  }
  const refreshed = refreshReplacementsWithDueAndKnown(resolved, learner);
  return { resolved, selected: selectNonAdjacentSpans(refreshed, blockText, options, learner) };
}

/**
 * Names an ambiguous match across visits to the same block text: its position and its lemma. A new
 * study word (new lemma) or a changed block (different cache key) never collides with an old key.
 */
export function wordDecisionKey(match: CandidateWordMatch): string {
  return `${match.start}:${match.end}:${eligibleTargetLemmas(match).join(',')}`;
}

/**
 * A stored block is reused when every word its plan would ask about now was already decided, so a
 * repeat visit never pays for the same question twice. It is asked again only when the plan has a
 * new word: a word that became due, a higher density, or a word the model left out last time.
 */
export function isStoredWordBlockUsable(
  stored: { decided: readonly string[] },
  plan: WordBlockPlan,
): boolean {
  const decided = new Set(stored.decided);
  return plan.ambiguousToResolve.every((m) => decided.has(wordDecisionKey(m)));
}
