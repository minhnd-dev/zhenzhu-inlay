import type { SourceLang, TargetLang, WordLexiconEntry } from '../shared/types.js';
import { toNfc } from './nfc-text.js';
import { koreanConjugatedForms } from './ko-conjugation.js';
import { isKnownKoreanWord, koreanNounStems } from './ko-particles.js';
import { multiTokenWordsFor, type MultiTokenWords } from './multi-token-words.js';
import { findWordBoundaries, type WordToken } from './word-boundaries.js';

export interface CandidateWordMatch {
  spanId: string;
  start: number;
  end: number;
  matchedText: string;
  entry: WordLexiconEntry;
  isAmbiguous: boolean;
}

const ZH_STRUCTURAL_PARTICLES = new Set([
  '的', '了', '吗', '呢', '吧', '啊', '着', '过', '地', '得', '呀', '哇', '啦', '嘛', '么',
]);

const HAS_WORD_CONTENT_RE = /[\p{L}\p{N}]/u;
const WORD_TOKEN_RE = /[\p{L}\p{N}]+/gu;
const WHITESPACE_ONLY_RE = /^\s+$/;
const NUMBERS_ONLY_RE = /^[\p{N}\s.,:%¥$]+$/u;
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]/g;

const zhSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', { granularity: 'word' })
    : null;

const jaSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

function segmentSliceWithIntl(slice: string): string[] {
  if (!slice) return [];
  if (zhSegmenter) {
    const out: string[] = [];
    for (const seg of zhSegmenter.segment(slice)) {
      if (seg.isWordLike) {
        out.push(seg.segment);
      }
    }
    return out;
  }
  return Array.from(slice).filter((ch) => HAS_WORD_CONTENT_RE.test(ch));
}

/**
 * Tokenizes a Chinese sentence into content words using longest-match over `dictionarySet`
 * combined with `Intl.Segmenter('zh', { granularity: 'word' })`, skipping punctuation,
 * numbers, and ultra-basic structural particles.
 */
export function tokenizeChineseContentWords(
  sentence: string,
  dictionarySet?: ReadonlySet<string>,
): string[] {
  const trimmed = sentence.trim();
  if (!trimmed) {
    return [];
  }

  let maxDictLen = 0;
  if (dictionarySet && dictionarySet.size > 0) {
    for (const word of dictionarySet) {
      if (word.length > maxDictLen) {
        maxDictLen = Math.min(12, word.length);
      }
    }
  }

  const rawTokens: string[] = [];
  if (dictionarySet && maxDictLen > 0) {
    let cursor = 0;
    let unmatchedStart = 0;

    while (cursor < trimmed.length) {
      let matchedWord: string | null = null;
      const upper = Math.min(maxDictLen, trimmed.length - cursor);
      for (let len = upper; len >= 2; len -= 1) {
        const candidate = trimmed.slice(cursor, cursor + len);
        if (dictionarySet.has(candidate)) {
          matchedWord = candidate;
          break;
        }
      }

      if (matchedWord) {
        if (unmatchedStart < cursor) {
          rawTokens.push(...segmentSliceWithIntl(trimmed.slice(unmatchedStart, cursor)));
        }
        rawTokens.push(matchedWord);
        cursor += matchedWord.length;
        unmatchedStart = cursor;
      } else {
        cursor += 1;
      }
    }

    if (unmatchedStart < trimmed.length) {
      rawTokens.push(...segmentSliceWithIntl(trimmed.slice(unmatchedStart)));
    }
  } else {
    rawTokens.push(...segmentSliceWithIntl(trimmed));
  }

  const out: string[] = [];
  for (const token of rawTokens) {
    const clean = token.trim();
    if (!clean) continue;
    if (!HAS_WORD_CONTENT_RE.test(clean)) continue;
    if (NUMBERS_ONLY_RE.test(clean)) continue;
    if (ZH_STRUCTURAL_PARTICLES.has(clean)) continue;
    out.push(clean);
  }
  return out;
}

function countCjkChars(text: string): number {
  const matches = text.match(CJK_CHAR_RE);
  return matches ? matches.length : 0;
}

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => HAS_WORD_CONTENT_RE.test(w)).length;
}

/**
 * Splits EN/VI/ZH/JA text into clean sentences preserving ending punctuation,
 * filtering out sentences shorter than `< 6` words (`< 8` CJK chars) or `> 400` chars.
 */
export function splitIntoSentences(text: string, lang: SourceLang): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  const isCjk = lang === 'zh' || lang === 'ja';
  const rawSentences: string[] = [];

  if (isCjk) {
    const cjkParts = normalized.split(/(?<=[。！？!?]+[」』”"')\]]*)\s*/u);
    for (const part of cjkParts) {
      const s = part.trim();
      if (s) rawSentences.push(s);
    }
  } else {
    // Split on sentence-ending punctuation followed by whitespace and uppercase/quote/CJK/letter,
    // avoiding decimal splits like `3.5`.
    let start = 0;
    for (let i = 0; i < normalized.length; i += 1) {
      const ch = normalized[i];
      if (ch !== '.' && ch !== '!' && ch !== '?') {
        continue;
      }
      const prev = normalized[i - 1];
      const next = normalized[i + 1];
      if (ch === '.' && prev !== undefined && /\d/.test(prev) && next !== undefined && /\d/.test(next)) {
        continue;
      }
      // Consume consecutive punctuation or closing quotes
      let end = i + 1;
      while (end < normalized.length && /[.!?"'”’)\]]/.test(normalized[end] ?? '')) {
        end += 1;
      }
      const after = normalized[end];
      if (after === undefined || /\s/.test(after)) {
        const slice = normalized.slice(start, end).trim();
        if (slice) rawSentences.push(slice);
        while (end < normalized.length && /\s/.test(normalized[end] ?? '')) {
          end += 1;
        }
        start = end;
        i = end - 1;
      }
    }
    if (start < normalized.length) {
      const tail = normalized.slice(start).trim();
      if (tail) rawSentences.push(tail);
    }
  }

  return rawSentences.filter((sentence) => {
    if (sentence.length > 400) {
      return false;
    }
    if (isCjk) {
      return countCjkChars(sentence) >= 8;
    }
    return countWords(sentence) >= 6;
  });
}

function getTriggersForDirection(
  entry: WordLexiconEntry,
  sourceLang: SourceLang,
  includePhrases: boolean,
): string[] {
  const customTriggers = entry.triggersByLang?.[sourceLang];
  let rawTriggers: readonly string[];
  if (customTriggers && customTriggers.length > 0) {
    rawTriggers = customTriggers;
  } else if (sourceLang === 'en') {
    rawTriggers = entry.enTriggers;
  } else if ((sourceLang as string) === (entry.targetLang as string)) {
    rawTriggers = entry.targetTriggers;
  } else {
    rawTriggers = [];
  }

  return rawTriggers
    .map((t) => t.trim())
    .filter((t) => {
      if (!t) return false;
      if (sourceLang === 'en' || sourceLang === 'ko') {
        const isMultiWord = /\s+/.test(t);
        if (!includePhrases && isMultiWord) {
          return false;
        }
      }
      return true;
    });
}

function getCjkSegmentBoundaries(text: string, sourceLang: 'zh' | 'ja'): Set<number> {
  const boundaries = new Set<number>([0, text.length]);
  const segmenter = sourceLang === 'zh' ? zhSegmenter : jaSegmenter;
  if (!segmenter) {
    for (let i = 0; i <= text.length; i += 1) {
      boundaries.add(i);
    }
    return boundaries;
  }
  for (const seg of segmenter.segment(text)) {
    boundaries.add(seg.index);
    boundaries.add(seg.index + seg.segment.length);
  }
  return boundaries;
}

interface RawMatchCandidate {
  start: number;
  end: number;
  entry: WordLexiconEntry;
}

interface TrieNode {
  children: Map<string, TrieNode>;
  entry?: WordLexiconEntry;
}

interface AlphaLexiconIndex {
  kind: 'alpha';
  phraseMap: Map<string, WordLexiconEntry>;
  maxWords: number;
}

interface CjkLexiconIndex {
  kind: 'cjk';
  root: TrieNode;
}

type CachedLexiconIndex = AlphaLexiconIndex | CjkLexiconIndex;

const lexiconIndexCache = new WeakMap<
  readonly WordLexiconEntry[],
  Map<string, CachedLexiconIndex>
>();

function buildAlphaLexiconIndex(
  lexicon: readonly WordLexiconEntry[],
  sourceLang: 'en' | 'ko',
  targetLang: TargetLang,
  includePhrases: boolean,
): AlphaLexiconIndex {
  const phraseMap = new Map<string, WordLexiconEntry>();
  let maxWords = 1;

  for (const entry of lexicon) {
    if (entry.targetLang !== targetLang) continue;
    const triggers = getTriggersForDirection(entry, sourceLang, includePhrases);
    for (const trigger of triggers) {
      const normalized = trigger.toLowerCase().replace(/\s+/g, ' ');
      if (!normalized) continue;
      const wordCount = normalized.split(' ').length;
      if (wordCount > maxWords) {
        maxWords = Math.min(4, wordCount);
      }
      // Preserve earliest (curated) entry when multiple entries share a trigger
      if (!phraseMap.has(normalized)) {
        phraseMap.set(normalized, entry);
      }
    }
  }
  if (sourceLang === 'ko') {
    addKoreanConjugatedForms(phraseMap);
  }

  return {
    kind: 'alpha',
    phraseMap,
    maxWords: Math.max(1, maxWords),
  };
}

/**
 * Adds the conjugated forms of each Korean verb or adjective trigger ("먹다" -> "먹어요"). A form
 * is left out when it is:
 * - another trigger, which keeps its own entry;
 * - a form of two different entries ("들어요" is both "듣다" and "들다"), since either pick may be
 *   wrong;
 * - also a known word plus particles ("나는" is "날다" + "는" but far more often "나" + "는").
 */
function addKoreanConjugatedForms(phraseMap: Map<string, WordLexiconEntry>): void {
  const triggers: ReadonlySet<string> = new Set(phraseMap.keys());
  // `null` marks a form two entries produce.
  const entryByForm = new Map<string, WordLexiconEntry | null>();
  for (const [trigger, entry] of phraseMap) {
    if (!trigger.endsWith('다') || trigger.includes(' ')) continue;
    const verbStem = trigger.slice(0, -1);
    for (const form of koreanConjugatedForms(trigger)) {
      if (triggers.has(form) || readsAsNounWithParticles(form, verbStem, triggers)) continue;
      const previous = entryByForm.get(form);
      entryByForm.set(form, previous === undefined || previous === entry ? entry : null);
    }
  }
  for (const [form, entry] of entryByForm) {
    if (entry) phraseMap.set(form, entry);
  }
}

/**
 * Whether `form` of a verb whose stem is `verbStem` also reads as a trigger or a known word plus
 * particles. A noun shorter than the verb stem does not count: in "공부하고" the particle "하고"
 * would take the verb's own 하, and it is "공부하다" + "고" far more often than "공부" + "하고".
 */
function readsAsNounWithParticles(form: string, verbStem: string, triggers: ReadonlySet<string>): boolean {
  return koreanNounStems(form).some(
    (noun) =>
      (triggers.has(noun) || isKnownKoreanWord(noun)) &&
      !(noun.length < verbStem.length && verbStem.startsWith(noun)),
  );
}

function buildCjkLexiconIndex(
  lexicon: readonly WordLexiconEntry[],
  sourceLang: 'zh' | 'ja',
  targetLang: TargetLang,
  includePhrases: boolean,
): CjkLexiconIndex {
  const root: TrieNode = { children: new Map() };

  for (const entry of lexicon) {
    if (entry.targetLang !== targetLang) continue;
    const triggers = getTriggersForDirection(entry, sourceLang, includePhrases);
    for (const trigger of triggers) {
      let node = root;
      for (let i = 0; i < trigger.length; i += 1) {
        const ch = trigger[i]!;
        let next = node.children.get(ch);
        if (!next) {
          next = { children: new Map() };
          node.children.set(ch, next);
        }
        node = next;
      }
      if (!node.entry) {
        node.entry = entry;
      }
    }
  }

  return {
    kind: 'cjk',
    root,
  };
}

function getOrBuildLexiconIndex(
  lexicon: readonly WordLexiconEntry[],
  sourceLang: SourceLang,
  targetLang: TargetLang,
  includePhrases: boolean,
): CachedLexiconIndex {
  let byDirection = lexiconIndexCache.get(lexicon);
  if (!byDirection) {
    byDirection = new Map();
    lexiconIndexCache.set(lexicon, byDirection);
  }

  const key = `${sourceLang}:${targetLang}:${includePhrases ? '1' : '0'}`;
  const cached = byDirection.get(key);
  if (cached) {
    return cached;
  }

  const built =
    sourceLang === 'zh' || sourceLang === 'ja'
      ? buildCjkLexiconIndex(lexicon, sourceLang, targetLang, includePhrases)
      : buildAlphaLexiconIndex(lexicon, sourceLang, targetLang, includePhrases);
  byDirection.set(key, built);
  return built;
}

function tokenizeAlphaBlock(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  WORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TOKEN_RE.exec(text)) !== null) {
    tokens.push({
      lower: match[0].toLowerCase(),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

/**
 * Finds triggers of one to `maxWords` (at most 3) whitespace-separated tokens. `stemsOf` gives
 * shorter forms of a phrase's last token to try when the full token is not a trigger, such as
 * Korean nouns without their particles; such a match ends where the stem ends.
 */
function collectAlphaCandidates(
  text: string,
  tokens: readonly WordToken[],
  index: AlphaLexiconIndex,
  stemsOf: (token: string) => readonly string[],
): RawMatchCandidate[] {
  if (index.phraseMap.size === 0 || tokens.length === 0) {
    return [];
  }

  const candidates: RawMatchCandidate[] = [];
  const maxN = Math.min(index.maxWords, 3);

  for (let i = 0; i < tokens.length; i += 1) {
    const first = tokens[i]!;
    let leading = '';
    let prevEnd = first.start;
    for (let n = 1; n <= maxN && i + n <= tokens.length; n += 1) {
      const last = tokens[i + n - 1]!;
      if (n > 1 && !WHITESPACE_ONLY_RE.test(text.slice(prevEnd, last.start))) {
        break;
      }
      const match = matchPhraseEndingWith(index, leading, last, stemsOf);
      if (match) {
        candidates.push({ start: first.start, end: match.end, entry: match.entry });
      }
      leading = `${leading}${last.lower} `;
      prevEnd = last.end;
    }
  }

  return candidates;
}

/** Looks up `leading` + `last`, then `leading` + each stem of `last`. */
function matchPhraseEndingWith(
  index: AlphaLexiconIndex,
  leading: string,
  last: WordToken,
  stemsOf: (token: string) => readonly string[],
): { entry: WordLexiconEntry; end: number } | undefined {
  const entry = index.phraseMap.get(`${leading}${last.lower}`);
  if (entry) {
    return { entry, end: last.end };
  }
  for (const stem of stemsOf(last.lower)) {
    const stemEntry = index.phraseMap.get(`${leading}${stem}`);
    if (stemEntry) {
      return { entry: stemEntry, end: last.start + stem.length };
    }
  }
  return undefined;
}

function collectCjkCandidates(
  text: string,
  sourceLang: 'zh' | 'ja',
  index: CjkLexiconIndex,
): RawMatchCandidate[] {
  if (index.root.children.size === 0) {
    return [];
  }

  const boundaries = getCjkSegmentBoundaries(text, sourceLang);
  const candidates: RawMatchCandidate[] = [];

  for (let start = 0; start < text.length; start += 1) {
    if (!boundaries.has(start)) {
      continue;
    }

    let node: TrieNode | undefined = index.root;
    let cursor = start;
    while (cursor < text.length && node) {
      node = node.children.get(text[cursor]!);
      if (!node) {
        break;
      }
      cursor += 1;
      if (node.entry && boundaries.has(cursor)) {
        candidates.push({
          start,
          end: cursor,
          entry: node.entry,
        });
      }
    }
  }

  return candidates;
}

/**
 * Keeps matches that start and end on word boundaries, the rule CJK matching already follows.
 * "sách" (book) inside "danh sách" (list) and "dog" inside "hot dog" are dropped. A trigger of the
 * lexicon is always one word, so a multi-word trigger is never split.
 */
function keepWholeWords(
  text: string,
  tokens: readonly WordToken[],
  multiTokenWords: MultiTokenWords,
  index: AlphaLexiconIndex,
  candidates: RawMatchCandidate[],
): RawMatchCandidate[] {
  if (candidates.length === 0) {
    return candidates;
  }
  const boundaries = findWordBoundaries(
    text,
    tokens,
    (phrase, original) => multiTokenWords.has(phrase, original) || index.phraseMap.has(phrase),
  );
  return candidates.filter((cand) => boundaries.has(cand.start) && boundaries.has(cand.end));
}

const noStems = (): readonly string[] => [];

function collectCandidates(
  text: string,
  sourceLang: SourceLang,
  index: CachedLexiconIndex,
): RawMatchCandidate[] {
  if (index.kind === 'cjk') {
    return collectCjkCandidates(text, sourceLang as 'zh' | 'ja', index);
  }
  const tokens = tokenizeAlphaBlock(text);
  const candidates = collectAlphaCandidates(
    text,
    tokens,
    index,
    sourceLang === 'ko' ? koreanNounStems : noStems,
  );
  const multiTokenWords = multiTokenWordsFor(sourceLang);
  return multiTokenWords
    ? keepWholeWords(text, tokens, multiTokenWords, index, candidates)
    : candidates;
}

/**
 * Finds non-overlapping longest-first lexicon trigger matches within a single text block.
 * Uses a cached index keyed by `(lexicon, sourceLang, targetLang, includePhrases)` so
 * large 2,500+ word lexicons match in O(words_in_block) for EN/VI or O(chars_in_block × maxLen)
 * for ZH/JA without scanning every lexicon entry per block.
 *
 * The block is matched in NFC form, and returned offsets and `matchedText` refer to `text` as given,
 * so a page that stores decomposed accents (NFD) gets the same matches.
 */
export function findLexiconMatchesInBlock(
  text: string,
  lexicon: readonly WordLexiconEntry[],
  sourceLang: SourceLang,
  targetLang: TargetLang,
  blockIndex: number,
  includePhrases: boolean,
): CandidateWordMatch[] {
  if (!text || lexicon.length === 0) {
    return [];
  }

  const index = getOrBuildLexiconIndex(lexicon, sourceLang, targetLang, includePhrases);
  const nfc = toNfc(text);
  const candidates = collectCandidates(nfc.text, sourceLang, index);

  if (candidates.length === 0) {
    return [];
  }

  // Greedily pick non-overlapping longest matches (ties broken by earliest start)
  candidates.sort((a, b) => {
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const chosen: RawMatchCandidate[] = [];
  for (const cand of candidates) {
    const overlaps = chosen.some((existing) => cand.start < existing.end && cand.end > existing.start);
    if (!overlaps) {
      chosen.push(cand);
    }
  }

  chosen.sort((a, b) => a.start - b.start);

  return chosen.map((c, idx) => {
    const start = nfc.toOriginalOffset(c.start);
    const end = nfc.toOriginalOffset(c.end);
    return {
      spanId: `b${blockIndex}_s${idx}`,
      start,
      end,
      matchedText: text.slice(start, end),
      entry: c.entry,
      isAmbiguous: c.entry.isAmbiguous,
    };
  });
}

/**
 * Wraps ambiguous spans in `⟦spanId:matchedText⟧` without mutating original match offsets.
 */
export function buildAnchoredBlock(
  text: string,
  matches: readonly CandidateWordMatch[],
): { anchoredText: string; ambiguousSpans: CandidateWordMatch[] } {
  const ambiguousSpans = [...matches]
    .filter((m) => m.isAmbiguous)
    .sort((a, b) => a.start - b.start);

  if (ambiguousSpans.length === 0) {
    return { anchoredText: text, ambiguousSpans: [] };
  }

  let out = '';
  let cursor = 0;

  for (const span of ambiguousSpans) {
    if (span.start < cursor || span.end > text.length) {
      continue;
    }
    out += text.slice(cursor, span.start);
    out += `⟦${span.spanId}:${span.matchedText}⟧`;
    cursor = span.end;
  }
  out += text.slice(cursor);

  return {
    anchoredText: out,
    ambiguousSpans,
  };
}
