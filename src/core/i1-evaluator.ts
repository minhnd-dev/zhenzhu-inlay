import type {
  DueCardEntry,
  SentenceTransform,
  TargetLang,
  TranslatedToken,
  TranslationStyle,
} from '../shared/types.js';
import { resolveEnglishLemma } from './en-lemmatizer.js';
import { resolveSpanishLemma } from './es-lemmatizer.js';
import { resolveJapaneseLemma } from './ja-deinflector.js';
import { resolveKoreanLemma } from './ko-lemmatizer.js';

export interface RawTranslatedToken {
  surface: string;
  lemma: string;
  reading: string;
  gloss: string;
}

export interface EvaluateSentenceI1Input {
  sentenceId: string;
  sourceSentence: string;
  targetSentence: string;
  tokens: readonly RawTranslatedToken[];
  knownWords: ReadonlySet<string>;
  dueCards: ReadonlyMap<string, DueCardEntry>;
  targetLang: TargetLang;
  style: TranslationStyle;
  triageScore: number;
  cacheHit: boolean;
  coreLexiconSet?: ReadonlySet<string>;
  /**
   * Optional legacy fallback that appends `(gloss)` inline for excess unknown words (> 2).
   * Defaults to `false` so sentences stay clean in-line and users inspect any word on hover.
   */
  enableInlineFallbackGloss?: boolean;
}

const HAS_LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;
const NUMBERS_OR_PUNCT_ONLY_RE = /^[\p{N}\s.,!?。、！？「」『』（）()[\]…—–\-:;'"¥$%]+$/u;

const JA_FUNCTION_WORDS = new Set([
  'は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'から', 'まで', 'より', 'や',
  'ね', 'よ', 'か', 'な', 'だ', 'です', 'ます', 'た', 'て', 'ない',
]);

const ZH_FUNCTION_WORDS = new Set([
  '的', '了', '吗', '呢', '吧', '啊', '着', '过', '地', '得', '呀', '哇', '啦', '嘛', '么',
]);

const KO_FUNCTION_WORDS = new Set([
  '은', '는', '이', '가', '을', '를', '에', '에서', '으로', '로', '와', '과', '의', '도', '만', '부터', '까지',
]);

const ES_FUNCTION_WORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'a', 'en', 'con',
  'por', 'para', 'y', 'o', 'pero', 'que', 'se', 'su', 'sus', 'es', 'son', 'fue', 'era', 'no', 'sí',
]);

const EN_FUNCTION_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from',
  'as', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'not',
]);

function isContentToken(surface: string, targetLang: TargetLang): boolean {
  const clean = surface.trim();
  if (!clean) return false;
  if (!HAS_LETTER_OR_DIGIT_RE.test(clean)) return false;
  if (NUMBERS_OR_PUNCT_ONLY_RE.test(clean)) return false;
  if (targetLang === 'ja' && JA_FUNCTION_WORDS.has(clean)) return false;
  if (targetLang === 'zh' && ZH_FUNCTION_WORDS.has(clean)) return false;
  if (targetLang === 'ko' && KO_FUNCTION_WORDS.has(clean)) return false;
  if (targetLang === 'es' && ES_FUNCTION_WORDS.has(clean.toLowerCase())) return false;
  if (targetLang === 'en' && EN_FUNCTION_WORDS.has(clean.toLowerCase())) return false;
  return true;
}

function isContentTokenAnyLang(surface: string): boolean {
  const clean = surface.trim();
  if (!clean) return false;
  if (!HAS_LETTER_OR_DIGIT_RE.test(clean)) return false;
  if (NUMBERS_OR_PUNCT_ONLY_RE.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (
    JA_FUNCTION_WORDS.has(clean) ||
    ZH_FUNCTION_WORDS.has(clean) ||
    KO_FUNCTION_WORDS.has(clean) ||
    ES_FUNCTION_WORDS.has(lower) ||
    EN_FUNCTION_WORDS.has(lower)
  ) {
    return false;
  }
  return true;
}

/**
 * Strict `i+1` filter for `Literal + Sentence i+1` (Depth 3) mode.
 * Allows opportunistic `Due` reviews, ideal `<= 2` unknown sentences, or longer sentences
 * (`>= 8` content tokens) with `<= 3` unknowns and `<= 25%` unknown density.
 * Rejects sentences with `>= 4` unknown words (unless they carry a `Due` card) so readers
 * aren't overwhelmed.
 */
export function passesStrictI1Filter(transform: SentenceTransform): boolean {
  if (transform.hasDueWord) {
    return true;
  }
  if (transform.unknownCount <= 2) {
    return true;
  }
  if (transform.unknownCount >= 4) {
    return false;
  }
  let contentTokenCount = 0;
  for (const tok of transform.tokens) {
    if (isContentTokenAnyLang(tok.surface)) {
      contentTokenCount += 1;
    }
  }
  return (
    contentTokenCount >= 8 &&
    transform.unknownCount <= 3 &&
    transform.unknownCount / contentTokenCount <= 0.25
  );
}

function resolveWithDeinflector(
  token: RawTranslatedToken,
  knownWords: ReadonlySet<string>,
  dueCards: ReadonlyMap<string, DueCardEntry>,
  resolveFn: (surface: string, dict: ReadonlySet<string>) => string,
  normalizeCase: boolean,
): string {
  const surface = normalizeCase ? token.surface.trim().toLowerCase() : token.surface.trim();
  const rawLemma = normalizeCase
    ? token.lemma.trim().toLowerCase() || surface
    : token.lemma.trim() || surface;

  if (knownWords.has(rawLemma) || dueCards.has(rawLemma)) {
    return rawLemma;
  }
  if (knownWords.has(surface) || dueCards.has(surface)) {
    return surface;
  }
  const knownFromSurface = resolveFn(surface, knownWords);
  if (knownWords.has(knownFromSurface)) {
    return knownFromSurface;
  }
  const knownFromLemma = resolveFn(rawLemma, knownWords);
  if (knownWords.has(knownFromLemma)) {
    return knownFromLemma;
  }
  const dueKeys = new Set(dueCards.keys());
  const dueFromSurface = resolveFn(surface, dueKeys);
  if (dueCards.has(dueFromSurface)) {
    return dueFromSurface;
  }
  const dueFromLemma = resolveFn(rawLemma, dueKeys);
  if (dueCards.has(dueFromLemma)) {
    return dueFromLemma;
  }
  return rawLemma;
}

function resolveLemmaForEvaluation(
  token: RawTranslatedToken,
  targetLang: TargetLang,
  knownWords: ReadonlySet<string>,
  dueCards: ReadonlyMap<string, DueCardEntry>,
): string {
  if (targetLang === 'ja') {
    return resolveWithDeinflector(token, knownWords, dueCards, resolveJapaneseLemma, false);
  }
  if (targetLang === 'ko') {
    return resolveWithDeinflector(token, knownWords, dueCards, resolveKoreanLemma, false);
  }
  if (targetLang === 'es') {
    return resolveWithDeinflector(token, knownWords, dueCards, resolveSpanishLemma, true);
  }
  if (targetLang === 'en') {
    return resolveWithDeinflector(token, knownWords, dueCards, resolveEnglishLemma, true);
  }
  return token.lemma.trim() || token.surface.trim();
}

function scoreLearningTargetPriority(
  lemma: string,
  surface: string,
  coreLexiconSet: ReadonlySet<string> | undefined,
  index: number,
): number {
  let score = 0;
  // Prefer core lexicon vocabulary matching the learner's target band
  if (coreLexiconSet?.has(lemma) || coreLexiconSet?.has(surface)) {
    score += 100;
  }
  // Prefer non-ASCII / non-katakana-proper-noun words
  if (/^[\u4e00-\u9fff\u3040-\u309f]+$/.test(lemma)) {
    score += 30;
  } else if (!/^[A-Za-z0-9._-]+$/.test(lemma)) {
    score += 15;
  }
  // Prefer concise 1-4 char words over long compounds/proper names
  if (lemma.length >= 1 && lemma.length <= 4) {
    score += 20 - lemma.length;
  }
  // Deterministic tie-breaker favoring earlier appearance
  return score * 1000 - index;
}

/**
 * Pure functional core for Adaptive Immersion `i+1` evaluation.
 * Highlights up to 2 best unknown learning targets per sentence (`isLearningTarget`) plus any due cards.
 * Keeps sentences clean in-line by default (`showInlineGloss = false`) so users hover any word for its gloss/reading;
 * optional `enableInlineFallbackGloss: true` restores inline `(gloss)` annotations on excess unknowns (`> 2`).
 */
export function evaluateSentenceI1(input: EvaluateSentenceI1Input): SentenceTransform {
  const evaluatedTokens: TranslatedToken[] = [];
  const unknownIndices: number[] = [];
  let hasDueWord = false;

  for (let i = 0; i < input.tokens.length; i += 1) {
    const raw = input.tokens[i];
    if (!raw) continue;

    const surface = raw.surface;
    const isContent = isContentToken(surface, input.targetLang);
    const resolvedLemma = resolveLemmaForEvaluation(
      raw,
      input.targetLang,
      input.knownWords,
      input.dueCards,
    );

    const isKnown = isContent ? input.knownWords.has(resolvedLemma) : true;
    const dueCard = isContent ? input.dueCards.get(resolvedLemma) : undefined;
    const isDue = dueCard !== undefined;
    if (isDue) {
      hasDueWord = true;
    }

    const token: TranslatedToken = {
      surface,
      lemma: resolvedLemma,
      reading: raw.reading.trim(),
      gloss: raw.gloss.trim(),
      isKnown,
      isDue,
      isLearningTarget: false,
      showInlineGloss: false,
      ...(dueCard ? { fsrsCard: dueCard.fsrsCard } : {}),
    };

    if (isContent && !isKnown && !isDue) {
      unknownIndices.push(evaluatedTokens.length);
    }

    evaluatedTokens.push(token);
  }

  let usedFallbackGloss = false;
  let learningTargetCount = 0;

  if (unknownIndices.length <= 2) {
    for (const idx of unknownIndices) {
      const token = evaluatedTokens[idx];
      if (!token) continue;
      token.isLearningTarget = true;
      token.showInlineGloss = false;
      learningTargetCount += 1;
    }
  } else {
    const ranked = unknownIndices
      .map((idx) => {
        const tok = evaluatedTokens[idx];
        return {
          idx,
          priority: tok
            ? scoreLearningTargetPriority(tok.lemma, tok.surface, input.coreLexiconSet, idx)
            : -Infinity,
        };
      })
      .sort((a, b) => b.priority - a.priority);

    const selectedSet = new Set(ranked.slice(0, 2).map((item) => item.idx));
    const enableInlineFallbackGloss = input.enableInlineFallbackGloss === true;
    usedFallbackGloss = enableInlineFallbackGloss;

    for (const idx of unknownIndices) {
      const token = evaluatedTokens[idx];
      if (!token) continue;
      if (selectedSet.has(idx)) {
        token.isLearningTarget = true;
        token.showInlineGloss = false;
        learningTargetCount += 1;
      } else {
        token.isLearningTarget = false;
        token.showInlineGloss = enableInlineFallbackGloss;
      }
    }
  }

  return {
    sentenceId: input.sentenceId,
    sourceSentence: input.sourceSentence,
    targetSentence: input.targetSentence,
    style: input.style,
    triageScore: input.triageScore,
    unknownCount: unknownIndices.length,
    learningTargetCount,
    hasDueWord,
    usedFallbackGloss,
    tokens: evaluatedTokens,
    cacheHit: input.cacheHit,
  };
}
