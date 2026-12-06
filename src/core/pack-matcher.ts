import { logger } from '../shared/logger.js';
import type {
  LoadedForwardPacks,
  LoadedLanguagePacks,
  LoadedReversePacks,
} from '../shared/pack-loader.js';
import type { CorePackV2, PackCoreItem, PackSense } from '../shared/pack-schema.js';
import { PACK_MAX_SENSES_PER_ENTRY } from '../shared/pack-schema.js';
import type {
  DueCardEntry,
  ProficiencyLevel,
  SenseOption,
  TargetLang,
  WordLexiconEntry,
} from '../shared/types.js';
import { resolveEnglishLemma } from './en-lemmatizer.js';
import { multiTokenWordsFor, type MultiTokenWords } from './multi-token-words.js';
import { toNfc } from './nfc-text.js';
import { buildMergedLexicon } from './personal-lexicon.js';
import {
  isReinforcementGlueWord,
  lemmaTier,
  type LearnerWords,
  type LemmaTier,
} from './span-selection.js';
import { findWordBoundaries, type WordToken } from './word-boundaries.js';
import { findLexiconMatchesInBlock, type CandidateWordMatch } from './zh-segmenter.js';

const EN_TOKEN_RE = /[\p{L}\p{N}]+/gu;
const ASCII_CAP_START_RE = /^[A-Z]/;
const SENTENCE_BOUNDARY_RE = /[.!?:\n…]/;
const OPENING_WRAPPER_RE = /["'“‘([]/;
const GERUND_OR_PAST_RE = /(?:ing|ed)$/i;
const SPACES_ONLY_RE = /^[ \t]+$/;

const NON_SENTENCE_END_ABBREVS: ReadonlySet<string> = new Set([
  'mr', 'mrs', 'ms', 'dr', 'st', 'prof', 'jr', 'sr', 'vs', 'etc',
]);

// Matches FUNCTION_WORDS excluded when building en-to-ja so they never false-lemmatize.
const EN_FUNCTION_WORDS: ReadonlySet<string> = new Set(
  `a an the this that these those i you he she it we they me him her us them my your his its our
their mine yours ours theirs be am is are was were been being do does did have has had will would shall should can could may
might must of in on at to for from by with about as into onto over under up down out off than then so and or but if because
while when where what which who whom whose why how not no yes all any some each every both either neither one there here
very too also just only even still yet again ever never more most less least much many few such own same other another
let get got make made go went come came say said thing things way`.split(/\s+/),
);

const POS_LABELS: Readonly<Record<string, string>> = {
  n: 'noun',
  v: 'verb',
  a: 'adj',
  r: 'adv',
};

interface ForwardPackIndex {
  enDictSet: ReadonlySet<string>;
  multiWordTriggers: ReadonlySet<string>;
}

const forwardIndexCache = new WeakMap<LoadedForwardPacks['pair'], ForwardPackIndex>();

function getForwardPackIndex(packs: LoadedForwardPacks): ForwardPackIndex {
  const cached = forwardIndexCache.get(packs.pair);
  if (cached) return cached;

  const keys = Object.keys(packs.pair.entries);
  const enDictSet = new Set<string>(keys);
  const multiWordTriggers = new Set<string>();
  for (const key of keys) {
    if (key.includes(' ')) {
      multiWordTriggers.add(key);
    }
  }
  const built: ForwardPackIndex = { enDictSet, multiWordTriggers };
  forwardIndexCache.set(packs.pair, built);
  return built;
}

function posLabel(pos: string): string {
  return Object.hasOwn(POS_LABELS, pos) ? POS_LABELS[pos]! : pos;
}

function toProficiencyLevel(levels: CorePackV2['levels'], levelIdx: number): ProficiencyLevel {
  return levels[levelIdx] ?? 'none';
}

function isPrecededBySentenceBoundary(text: string, start: number): boolean {
  let i = start - 1;
  while (i >= 0) {
    const ch = text[i];
    if (!ch) break;
    if (ch === '\n') return true;
    if (ch === ' ' || ch === '\t' || ch === '\r' || OPENING_WRAPPER_RE.test(ch)) {
      i -= 1;
      continue;
    }
    if (!SENTENCE_BOUNDARY_RE.test(ch)) {
      return false;
    }
    if (ch === '.') {
      let wordStart = i - 1;
      while (wordStart >= 0 && /[A-Za-z]/.test(text[wordStart]!)) {
        wordStart -= 1;
      }
      const prevWord = text.slice(wordStart + 1, i).toLowerCase();
      if (NON_SENTENCE_END_ABBREVS.has(prevWord)) {
        return false;
      }
    }
    return true;
  }
  return true;
}

function isMidSentenceCap(text: string, start: number, raw: string): boolean {
  return ASCII_CAP_START_RE.test(raw) && !isPrecededBySentenceBoundary(text, start);
}

interface RawEnToken extends WordToken {
  raw: string;
}

interface ProperNounGuards {
  skip: Set<number>;
  forceAmbiguous: Set<number>;
}

/**
 * Returns token indices belonging to multi-word capitalized proper-noun runs (e.g. `FA Cup`,
 * `Tsukiji Fish Market`, `Blue Jacket`) that should be skipped, plus sentence-initial multi-word
 * capitalized heads (e.g. `Airport` in `Airport Express`) that must still pass through WSD.
 */
function findProperNounSkipTokens(text: string, tokens: readonly RawEnToken[]): ProperNounGuards {
  const skip = new Set<number>();
  const forceAmbiguous = new Set<number>();
  let i = 0;
  while (i < tokens.length) {
    const first = tokens[i];
    if (!first || !ASCII_CAP_START_RE.test(first.raw)) {
      i += 1;
      continue;
    }

    let endIdx = i;
    while (endIdx + 1 < tokens.length) {
      const cur = tokens[endIdx]!;
      const next = tokens[endIdx + 1]!;
      const gap = text.slice(cur.end, next.start);
      if (!SPACES_ONLY_RE.test(gap) || !ASCII_CAP_START_RE.test(next.raw)) {
        break;
      }
      endIdx += 1;
    }

    if (endIdx > i) {
      const runAtSentenceStart = isPrecededBySentenceBoundary(text, first.start);
      if (runAtSentenceStart) {
        forceAmbiguous.add(i);
        for (let k = i + 1; k <= endIdx; k += 1) {
          skip.add(k);
        }
      } else {
        for (let k = i; k <= endIdx; k += 1) {
          skip.add(k);
        }
      }
    }
    i = endIdx + 1;
  }
  return { skip, forceAmbiguous };
}

interface PickedTarget {
  targetId: number;
  item: PackCoreItem;
  verified: boolean;
  tier: LemmaTier;
}

function pickBestTargetForSense(
  sense: PackSense,
  core: CorePackV2,
  learner: LearnerWords,
  maxBand: number,
): PickedTarget | null {
  const targetIds = sense[2];
  const verifiedMask = sense[3];

  const isVerified = (idx: number): boolean => idx < 30 && (verifiedMask & (1 << idx)) !== 0;

  // Tier 1: due cards (ignore maxTargetBand so user reviews always surface)
  for (let idx = 0; idx < targetIds.length; idx += 1) {
    const tid = targetIds[idx]!;
    const item = core.items[tid];
    if (!item) continue;
    if (learner.dueCards.has(item[0])) {
      return { targetId: tid, item, verified: isVerified(idx), tier: 1 };
    }
  }

  // Tier 2: new words within learner's i+1 band
  for (let idx = 0; idx < targetIds.length; idx += 1) {
    const tid = targetIds[idx]!;
    const item = core.items[tid];
    if (!item) continue;
    const lemma = item[0];
    if (!learner.allKnown.has(lemma) && !learner.explicitKnown.has(lemma) && item[2] <= maxBand) {
      return { targetId: tid, item, verified: isVerified(idx), tier: 2 };
    }
  }

  // Tier 3: preset reinforcement words (excluding high-frequency glue words)
  for (let idx = 0; idx < targetIds.length; idx += 1) {
    const tid = targetIds[idx]!;
    const item = core.items[tid];
    if (!item) continue;
    const lemma = item[0];
    if (
      learner.allKnown.has(lemma) &&
      !learner.explicitKnown.has(lemma) &&
      !isReinforcementGlueWord(lemma)
    ) {
      return { targetId: tid, item, verified: isVerified(idx), tier: 3 };
    }
  }

  return null;
}

interface RawPackMatch {
  start: number;
  end: number;
  matchedText: string;
  entry: WordLexiconEntry;
  isAmbiguous: boolean;
  hasDue: boolean;
}

interface PersonalLexiconMemo {
  key: string;
  entries: readonly WordLexiconEntry[];
}

const personalLexiconMemoByTarget = new Map<TargetLang, PersonalLexiconMemo>();

function getCachedPersonalLexicon(
  personalCards: readonly DueCardEntry[],
  excludeLemmas: ReadonlySet<string> | null,
  targetLang: TargetLang,
): readonly WordLexiconEntry[] {
  const nonCoreCards = excludeLemmas
    ? personalCards.filter(
        (c) =>
          c.targetLang === targetLang &&
          c.gloss.trim().length > 0 &&
          !excludeLemmas.has(c.lemma.trim()),
      )
    : personalCards.filter((c) => c.targetLang === targetLang && c.gloss.trim().length > 0);

  if (nonCoreCards.length === 0) {
    return [];
  }

  const key = `${excludeLemmas ? excludeLemmas.size : -1}\0${nonCoreCards
    .map((c) => `${c.lemma}\t${c.gloss.trim()}`)
    .join('\n')}`;
  const cached = personalLexiconMemoByTarget.get(targetLang);
  if (cached && cached.key === key) {
    return cached.entries;
  }

  const built = buildMergedLexicon([], nonCoreCards, targetLang);
  personalLexiconMemoByTarget.set(targetLang, { key, entries: built });
  return built;
}

function mergePersonalMatches(
  text: string,
  packMatches: readonly RawPackMatch[],
  personalCards: readonly DueCardEntry[],
  learner: LearnerWords,
  reachableCoreLemmas: ReadonlySet<string> | null,
  sourceLang: LoadedLanguagePacks['sourceLang'],
  targetLang: TargetLang,
  blockIndex: number,
  includePhrases: boolean,
): CandidateWordMatch[] {
  const personalLexicon = getCachedPersonalLexicon(personalCards, reachableCoreLemmas, targetLang);
  const combined: RawPackMatch[] = [...packMatches];

  if (personalLexicon.length > 0) {
    const personalHits = findLexiconMatchesInBlock(
      text,
      personalLexicon,
      sourceLang,
      targetLang,
      blockIndex,
      includePhrases,
    );
    for (const hit of personalHits) {
      if (lemmaTier(hit.entry.lemma, learner) === null) continue;
      const isPersonalDue = learner.dueCards.has(hit.entry.lemma);
      const overlappingIndices: number[] = [];
      let maxOverlappedLen = 0;
      let anyOverlappedDue = false;

      for (let i = 0; i < combined.length; i += 1) {
        const existing = combined[i]!;
        if (hit.start < existing.end && hit.end > existing.start) {
          overlappingIndices.push(i);
          if (existing.hasDue) anyOverlappedDue = true;
          const existingLen = existing.end - existing.start;
          if (existingLen > maxOverlappedLen) maxOverlappedLen = existingLen;
        }
      }

      if (overlappingIndices.length === 0) {
        combined.push({
          start: hit.start,
          end: hit.end,
          matchedText: hit.matchedText,
          entry: { ...hit.entry, isAmbiguous: true },
          isAmbiguous: true,
          hasDue: isPersonalDue,
        });
        continue;
      }

      const personalLen = hit.end - hit.start;
      // Due or strictly longer personal card displaces non-due shorter pack matches.
      if (!anyOverlappedDue && (isPersonalDue || personalLen > maxOverlappedLen)) {
        for (let i = overlappingIndices.length - 1; i >= 0; i -= 1) {
          combined.splice(overlappingIndices[i]!, 1);
        }
        combined.push({
          start: hit.start,
          end: hit.end,
          matchedText: hit.matchedText,
          entry: { ...hit.entry, isAmbiguous: true },
          isAmbiguous: true,
          hasDue: isPersonalDue,
        });
      }
    }
  }

  combined.sort((a, b) => a.start - b.start);
  return combined.map((m, idx) => ({
    spanId: `b${blockIndex}_s${idx}`,
    start: m.start,
    end: m.end,
    matchedText: m.matchedText,
    entry: m.entry,
    isAmbiguous: m.isAmbiguous,
  }));
}

function matchForwardPackInBlock(
  text: string,
  packs: LoadedForwardPacks,
  personalCards: readonly DueCardEntry[],
  learner: LearnerWords,
  blockIndex: number,
  includePhrases: boolean,
): CandidateWordMatch[] {
  const nfc = toNfc(text);
  const nfcText = nfc.text;
  const index = getForwardPackIndex(packs);

  const tokens: RawEnToken[] = [];
  EN_TOKEN_RE.lastIndex = 0;
  let tokMatch: RegExpExecArray | null;
  while ((tokMatch = EN_TOKEN_RE.exec(nfcText)) !== null) {
    const raw = tokMatch[0];
    tokens.push({
      raw,
      lower: raw.toLowerCase(),
      start: tokMatch.index,
      end: tokMatch.index + raw.length,
    });
  }

  if (tokens.length === 0) {
    return mergePersonalMatches(
      text,
      [],
      personalCards,
      learner,
      packs.reachableCoreLemmas,
      packs.sourceLang,
      packs.targetLang,
      blockIndex,
      includePhrases,
    );
  }

  const baseMultiWord: MultiTokenWords | undefined = multiTokenWordsFor(packs.sourceLang);
  const combinedMultiWord = (phrase: string, original: string): boolean =>
    Boolean(baseMultiWord?.has(phrase, original)) || index.multiWordTriggers.has(phrase);

  const boundaries = findWordBoundaries(nfcText, tokens, combinedMultiWord);
  const { skip: properNounSkip, forceAmbiguous } = findProperNounSkipTokens(nfcText, tokens);
  const maxBand = learner.maxTargetBand ?? packs.core.levels.length - 1;

  const packMatches: RawPackMatch[] = [];
  let rawHits = 0;
  let eligibleHits = 0;
  let localCount = 0;
  let ambiguousCount = 0;
  let dueHits = 0;

  const buildCandidateForKey = (
    enKey: string,
    startNfc: number,
    endNfc: number,
    midCap: boolean,
  ): RawPackMatch | null => {
    const entryTuple = packs.pair.entries[enKey];
    if (!entryTuple) return null;
    rawHits += 1;

    const safeFlag = entryTuple[0];
    const packSenses = entryTuple[1];
    const offTargets = entryTuple[2] ?? [];

    const options: SenseOption[] = [];
    const matchedTargets: PickedTarget[] = [];
    let unmatchedSenseCount = 0;

    for (let i = 0; i < packSenses.length; i += 1) {
      const sense = packSenses[i]!;
      const picked = pickBestTargetForSense(sense, packs.core, learner, maxBand);
      if (picked) {
        matchedTargets.push(picked);
        const [lemma, reading, _lv, _posStr, coreGloss] = picked.item;
        options.push({
          id: `s${i}`,
          descriptionEn: `(${posLabel(sense[0])}) ${sense[1] || coreGloss}`,
          targetText: lemma,
          reading,
          gloss: coreGloss || sense[1],
          isMatch: true,
        });
      } else {
        unmatchedSenseCount += 1;
        options.push({
          id: `s${i}`,
          descriptionEn: `(${posLabel(sense[0])}) ${sense[1]}`,
          isMatch: false,
        });
      }
    }

    if (matchedTargets.length === 0) {
      return null;
    }

    for (let j = 0; j < offTargets.length; j += 1) {
      const offGloss = offTargets[j];
      if (!offGloss) continue;
      options.push({
        id: `o${j}`,
        descriptionEn: offGloss,
        isMatch: false,
      });
    }

    matchedTargets.sort((a, b) => a.tier - b.tier);
    const primary = matchedTargets[0]!;
    const [primaryLemma, primaryReading, primaryLevelIdx, _pos, primaryGloss] = primary.item;

    const origStart = nfc.toOriginalOffset(startNfc);
    const origEnd = nfc.toOriginalOffset(endNfc);
    const matchedText = text.slice(origStart, origEnd);

    const isLocalSafe =
      safeFlag === 1 &&
      matchedTargets.length === 1 &&
      unmatchedSenseCount === 0 &&
      offTargets.length === 0 &&
      primary.verified &&
      !midCap &&
      !GERUND_OR_PAST_RE.test(matchedText);

    const isAmbiguous = !isLocalSafe;
    const hasDue = matchedTargets.some((t) => t.tier === 1);

    eligibleHits += 1;
    if (isAmbiguous) ambiguousCount += 1;
    else localCount += 1;
    if (hasDue) dueHits += 1;

    const lexEntry: WordLexiconEntry = {
      id: `pack:${packs.sourceLang}:${packs.targetLang}:${enKey}`,
      targetLang: packs.targetLang,
      lemma: primaryLemma,
      reading: primaryReading,
      glossEn: primaryGloss,
      glossVi: '',
      level: toProficiencyLevel(packs.core.levels, primaryLevelIdx),
      enTriggers: [enKey],
      viTriggers: [],
      targetTriggers: [primaryLemma],
      senses: options,
      isAmbiguous,
    };

    return {
      start: origStart,
      end: origEnd,
      matchedText,
      entry: lexEntry,
      isAmbiguous,
      hasDue,
    };
  };

  let ti = 0;
  while (ti < tokens.length) {
    if (properNounSkip.has(ti)) {
      ti += 1;
      continue;
    }
    const tok = tokens[ti]!;

    // Try 4..2-token phrase keys first when every token is clean and the phrase spans boundaries.
    let matchedMulti = false;
    for (let spanLen = Math.min(4, tokens.length - ti); spanLen >= 2; spanLen -= 1) {
      let validSpan = true;
      const parts: string[] = [tok.lower];
      let forceCapGuard =
        isMidSentenceCap(nfcText, tok.start, tok.raw) || forceAmbiguous.has(ti);
      for (let offset = 1; offset < spanLen; offset += 1) {
        const idx = ti + offset;
        if (properNounSkip.has(idx)) {
          validSpan = false;
          break;
        }
        const prev = tokens[idx - 1]!;
        const cur = tokens[idx]!;
        if (!SPACES_ONLY_RE.test(nfcText.slice(prev.end, cur.start))) {
          validSpan = false;
          break;
        }
        parts.push(cur.lower);
        if (isMidSentenceCap(nfcText, cur.start, cur.raw) || forceAmbiguous.has(idx)) {
          forceCapGuard = true;
        }
      }
      if (!validSpan) continue;
      const last = tokens[ti + spanLen - 1]!;
      if (!boundaries.has(tok.start) || !boundaries.has(last.end)) continue;

      const phraseKey = parts.join(' ');
      if (index.multiWordTriggers.has(phraseKey)) {
        const hit = buildCandidateForKey(phraseKey, tok.start, last.end, forceCapGuard);
        if (hit) {
          packMatches.push(hit);
          ti += spanLen;
          matchedMulti = true;
          break;
        }
      }
    }
    if (matchedMulti) continue;

    if (!boundaries.has(tok.start) || !boundaries.has(tok.end) || EN_FUNCTION_WORDS.has(tok.lower)) {
      ti += 1;
      continue;
    }

    const enKey = resolveEnglishLemma(tok.lower, index.enDictSet);
    if (index.enDictSet.has(enKey)) {
      const hit = buildCandidateForKey(
        enKey,
        tok.start,
        tok.end,
        isMidSentenceCap(nfcText, tok.start, tok.raw) || forceAmbiguous.has(ti),
      );
      if (hit) {
        packMatches.push(hit);
      }
    }
    ti += 1;
  }

  logger.debug('viewport.pack_filtered', {
    rawHits,
    eligibleHits,
    localCount,
    ambiguousCount,
    dueHits,
  });

  return mergePersonalMatches(
    text,
    packMatches,
    personalCards,
    learner,
    packs.reachableCoreLemmas,
    packs.sourceLang,
    packs.targetLang,
    blockIndex,
    includePhrases,
  );
}

interface ReverseSegment {
  text: string;
  start: number;
  end: number;
}

const jaPackSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

interface ReversePackIndex {
  keys: ReadonlySet<string>;
  maxKeyLen: number;
}

const reverseIndexCache = new WeakMap<LoadedReversePacks['reverse'], ReversePackIndex>();

function getReversePackIndex(packs: LoadedReversePacks): ReversePackIndex {
  const cached = reverseIndexCache.get(packs.reverse);
  if (cached) return cached;

  const keys = new Set<string>();
  let maxKeyLen = 1;
  for (const key of Object.keys(packs.reverse.entries)) {
    keys.add(key);
    if (key.length > maxKeyLen) maxKeyLen = key.length;
  }
  const built: ReversePackIndex = { keys, maxKeyLen };
  reverseIndexCache.set(packs.reverse, built);
  return built;
}

function matchReversePackInBlock(
  text: string,
  packs: LoadedReversePacks,
  personalCards: readonly DueCardEntry[],
  learner: LearnerWords,
  blockIndex: number,
  includePhrases: boolean,
): CandidateWordMatch[] {
  const nfc = toNfc(text);
  const nfcText = nfc.text;
  const revIdx = getReversePackIndex(packs);

  const segments: ReverseSegment[] = [];
  if (jaPackSegmenter) {
    for (const seg of jaPackSegmenter.segment(nfcText)) {
      if (seg.isWordLike) {
        segments.push({
          text: seg.segment,
          start: seg.index,
          end: seg.index + seg.segment.length,
        });
      }
    }
  } else {
    for (let i = 0; i < nfcText.length; i += 1) {
      if (!/\s/.test(nfcText[i]!)) {
        segments.push({ text: nfcText[i]!, start: i, end: i + 1 });
      }
    }
  }

  const packMatches: RawPackMatch[] = [];
  let rawHits = 0;
  let eligibleHits = 0;
  const localCount = 0;
  let ambiguousCount = 0;
  let dueHits = 0;

  let i = 0;
  while (i < segments.length) {
    let matchedLen = 0;
    let matchedKey = '';
    let matchedEnd = 0;

    // Longest-first over up to 3 contiguous word segments when joined length <= maxKeyLen.
    for (let span = Math.min(3, segments.length - i); span >= 1; span -= 1) {
      const startSeg = segments[i]!;
      const endSeg = segments[i + span - 1]!;
      if (endSeg.end - startSeg.start > revIdx.maxKeyLen) continue;
      // Ensure segments are directly contiguous in text (no spaces/punctuation between them).
      let contiguous = true;
      for (let k = i; k < i + span - 1; k += 1) {
        if (segments[k]!.end !== segments[k + 1]!.start) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) continue;

      const candidate = nfcText.slice(startSeg.start, endSeg.end);
      if (revIdx.keys.has(candidate)) {
        matchedKey = candidate;
        matchedEnd = endSeg.end;
        matchedLen = span;
        break;
      }
    }

    if (matchedLen === 0) {
      i += 1;
      continue;
    }

    const sensesRaw = packs.reverse.entries[matchedKey];
    if (!sensesRaw || sensesRaw.length === 0) {
      i += 1;
      continue;
    }
    rawHits += 1;

    const rankedSenses: Array<{
      tier: LemmaTier | null;
      idx: number;
      option: SenseOption;
      enLemma: string;
      bestGlossText: string;
    }> = [];
    let bestLemma = '';
    let bestGloss = '';
    let bestTier: LemmaTier | null = null;
    let hasDue = false;

    for (let sIdx = 0; sIdx < sensesRaw.length; sIdx += 1) {
      const [pos, enLemma, gloss] = sensesRaw[sIdx]!;
      let tier: LemmaTier | null = null;
      if (learner.dueCards.has(enLemma)) {
        tier = 1;
        hasDue = true;
      } else if (learner.explicitKnown.has(enLemma)) {
        tier = null;
      } else if (!learner.allKnown.has(enLemma)) {
        tier = 2;
      } else if (!isReinforcementGlueWord(enLemma)) {
        tier = 3;
      }

      if (tier !== null && (bestTier === null || tier < bestTier)) {
        bestTier = tier;
        bestLemma = enLemma;
        bestGloss = gloss || matchedKey;
      }

      rankedSenses.push({
        tier,
        idx: sIdx,
        enLemma,
        bestGlossText: gloss || matchedKey,
        option: {
          id: `r${sIdx}`,
          descriptionEn: `(${posLabel(pos)}) ${gloss || enLemma}`,
          targetText: enLemma,
          reading: '',
          gloss: matchedKey,
          isMatch: tier !== null,
        },
      });
    }

    if (bestTier === null || !bestLemma) {
      i += matchedLen;
      continue;
    }

    // Prioritize due / eligible senses so MAX_SENSES_PER_SPAN (8) never truncates them.
    rankedSenses.sort((a, b) => (a.tier ?? 99) - (b.tier ?? 99) || a.idx - b.idx);
    const options = rankedSenses.slice(0, PACK_MAX_SENSES_PER_ENTRY).map((r) => r.option);

    const origStart = nfc.toOriginalOffset(segments[i]!.start);
    const origEnd = nfc.toOriginalOffset(matchedEnd);
    const matchedText = text.slice(origStart, origEnd);
    // Reverse pack lacks safeFlag & homograph verification, so always route through WSD.
    const isAmbiguous = true;

    eligibleHits += 1;
    ambiguousCount += 1;
    if (hasDue) dueHits += 1;

    packMatches.push({
      start: origStart,
      end: origEnd,
      matchedText,
      entry: {
        id: `pack:${packs.sourceLang}:${packs.targetLang}:${matchedKey}`,
        targetLang: packs.targetLang,
        lemma: bestLemma,
        reading: '',
        glossEn: bestGloss,
        glossVi: '',
        level: 'none',
        enTriggers: [],
        viTriggers: [],
        targetTriggers: [matchedKey],
        senses: options,
        isAmbiguous,
      },
      isAmbiguous,
      hasDue,
    });

    i += matchedLen;
  }

  logger.debug('viewport.pack_filtered', {
    rawHits,
    eligibleHits,
    localCount,
    ambiguousCount,
    dueHits,
  });

  return mergePersonalMatches(
    text,
    packMatches,
    personalCards,
    learner,
    null,
    packs.sourceLang,
    packs.targetLang,
    blockIndex,
    includePhrases,
  );
}

/**
 * Matches a single DOM text block against v2 dictionary packs, applying compound word boundaries,
 * mid-sentence proper-noun guards, per-sense learner filtering, and personal card fallback.
 */
export function findPackMatchesInBlock(
  text: string,
  packs: LoadedLanguagePacks,
  personalCards: readonly DueCardEntry[],
  learner: LearnerWords,
  blockIndex: number,
  includePhrases: boolean,
): CandidateWordMatch[] {
  if (!text) return [];
  if (packs.kind === 'forward') {
    return matchForwardPackInBlock(text, packs, personalCards, learner, blockIndex, includePhrases);
  }
  return matchReversePackInBlock(text, packs, personalCards, learner, blockIndex, includePhrases);
}
