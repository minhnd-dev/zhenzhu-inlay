import { getCoreLexicon } from '../shared/presets.js';
import type { DueCardEntry, NativeLang, TargetLang } from '../shared/types.js';
import { resolveEnglishLemma } from './en-lemmatizer.js';
import { resolveSpanishLemma } from './es-lemmatizer.js';
import type { RawTranslatedToken } from './i1-evaluator.js';
import { resolveJapaneseLemma } from './ja-deinflector.js';
import { resolveKoreanLemma } from './ko-lemmatizer.js';
import { getCommonWordKeys, lookupCommonWordGloss } from './particle-dict.js';

const HAS_WORD_CONTENT_RE = /[\p{L}\p{N}]/u;
const PUNCT_OR_SPACE_RE = /^[\s\p{P}\p{S}]+$/u;
const HANZI_ONLY_RE = /^[\u4e00-\u9fff\u3400-\u4dbf]+$/;
const ZH_SUFFIX_PARTICLES = new Set(['的', '了', '们', '吗', '呢', '吧', '啊']);

const zhSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', { granularity: 'word' })
    : null;

const jaSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

const baseDictionaryCache: Partial<Record<TargetLang, ReadonlySet<string>>> = {};

function getBaseDictionarySet(targetLang: TargetLang): ReadonlySet<string> {
  const cached = baseDictionaryCache[targetLang];
  if (cached) {
    return cached;
  }
  const set = new Set<string>(getCommonWordKeys(targetLang));
  for (const entry of getCoreLexicon(targetLang)) {
    if (entry.lemma.trim()) {
      set.add(entry.lemma.trim());
    }
  }
  baseDictionaryCache[targetLang] = set;
  return set;
}

function buildCombinedDictionary(
  targetLang: TargetLang,
  knownWords?: ReadonlySet<string>,
  dueCards?: ReadonlyMap<string, DueCardEntry>,
): ReadonlySet<string> {
  const base = getBaseDictionarySet(targetLang);
  if ((!knownWords || knownWords.size === 0) && (!dueCards || dueCards.size === 0)) {
    return base;
  }
  const combined = new Set<string>(base);
  if (knownWords) {
    for (const word of knownWords) {
      const trimmed = word.trim();
      if (trimmed) combined.add(trimmed);
    }
  }
  if (dueCards) {
    for (const key of dueCards.keys()) {
      const trimmed = key.trim();
      if (trimmed) combined.add(trimmed);
    }
  }
  return combined;
}

function segmentFallbackSlice(slice: string, segmenter: Intl.Segmenter | null): string[] {
  if (!slice) return [];
  if (segmenter) {
    const out: string[] = [];
    for (const seg of segmenter.segment(slice)) {
      if (seg.segment) {
        out.push(seg.segment);
      }
    }
    return out;
  }
  return Array.from(slice);
}

function isIgnorableSegment(segment: string): boolean {
  const clean = segment.trim();
  if (!clean) return true;
  if (PUNCT_OR_SPACE_RE.test(clean)) return true;
  return !HAS_WORD_CONTENT_RE.test(clean);
}

function splitChineseSuffixParticle(
  segment: string,
  dictionary: ReadonlySet<string>,
): string[] {
  if (segment.length < 2 || dictionary.has(segment)) {
    return [segment];
  }
  const lastChar = segment.charAt(segment.length - 1);
  if (!ZH_SUFFIX_PARTICLES.has(lastChar)) {
    return [segment];
  }
  const stem = segment.slice(0, -1);
  if (!stem || isIgnorableSegment(stem)) {
    return [segment];
  }
  return [stem, lastChar];
}

function synthesizeHanziReading(surface: string, nativeLang: NativeLang): string {
  if (surface.length < 2 || !HANZI_ONLY_RE.test(surface)) {
    return '';
  }
  const readings: string[] = [];
  for (const ch of surface) {
    const entry = lookupCommonWordGloss(ch, 'zh', nativeLang);
    if (!entry?.reading) {
      return '';
    }
    readings.push(entry.reading);
  }
  return readings.join(' ');
}

function splitUnrecognizedChineseParticles(
  segment: string,
  dictionary: ReadonlySet<string>,
  nativeLang: NativeLang,
): string[] {
  if (segment.length < 2 || dictionary.has(segment) || !HANZI_ONLY_RE.test(segment)) {
    return [segment];
  }
  const chars = Array.from(segment);
  if (chars.every((ch) => lookupCommonWordGloss(ch, 'zh', nativeLang) !== null)) {
    return chars;
  }
  return [segment];
}

function tokenizeChineseTranslated(
  text: string,
  nativeLang: NativeLang,
  dictionary: ReadonlySet<string>,
  dueCards?: ReadonlyMap<string, DueCardEntry>,
): RawTranslatedToken[] {
  let maxDictLen = 0;
  for (const word of dictionary) {
    if (word.length > maxDictLen) {
      maxDictLen = Math.min(12, word.length);
    }
  }

  const rawSegments: string[] = [];
  if (maxDictLen >= 2) {
    let cursor = 0;
    let unmatchedStart = 0;
    while (cursor < text.length) {
      let matched: string | null = null;
      const upper = Math.min(maxDictLen, text.length - cursor);
      for (let len = upper; len >= 2; len -= 1) {
        const cand = text.slice(cursor, cursor + len);
        if (dictionary.has(cand)) {
          matched = cand;
          break;
        }
      }
      if (matched) {
        if (unmatchedStart < cursor) {
          rawSegments.push(...segmentFallbackSlice(text.slice(unmatchedStart, cursor), zhSegmenter));
        }
        rawSegments.push(matched);
        cursor += matched.length;
        unmatchedStart = cursor;
      } else {
        cursor += 1;
      }
    }
    if (unmatchedStart < text.length) {
      rawSegments.push(...segmentFallbackSlice(text.slice(unmatchedStart), zhSegmenter));
    }
  } else {
    rawSegments.push(...segmentFallbackSlice(text, zhSegmenter));
  }

  const out: RawTranslatedToken[] = [];
  for (const raw of rawSegments) {
    const clean = raw.trim();
    if (isIgnorableSegment(clean)) continue;
    for (const part of splitChineseSuffixParticle(clean, dictionary)) {
      for (const sub of splitUnrecognizedChineseParticles(part, dictionary, nativeLang)) {
        if (isIgnorableSegment(sub)) continue;
        const dict = lookupCommonWordGloss(sub, 'zh', nativeLang);
        const due = dueCards?.get(sub);
        const reading = dict?.reading || due?.reading || synthesizeHanziReading(sub, nativeLang);
        const gloss = dict?.gloss || due?.gloss || '';
        out.push({ surface: sub, lemma: sub, reading, gloss });
      }
    }
  }
  return out;
}

function tokenizeJapaneseTranslated(
  text: string,
  nativeLang: NativeLang,
  dictionary: ReadonlySet<string>,
  dueCards?: ReadonlyMap<string, DueCardEntry>,
): RawTranslatedToken[] {
  const rawSegments = segmentFallbackSlice(text, jaSegmenter);
  const segments = rawSegments.map((s) => s.trim()).filter((s) => !isIgnorableSegment(s));
  const out: RawTranslatedToken[] = [];

  for (let i = 0; i < segments.length; ) {
    let surface = segments[i]!;
    let lemma = resolveJapaneseLemma(surface, dictionary);
    let step = 1;

    // Merge split verb+auxiliary sequences like ['飲み', 'まし', 'た'] when deinflection hits dictionary.
    if (!dictionary.has(surface)) {
      const maxAhead = Math.min(4, segments.length - i);
      for (let len = maxAhead; len >= 2; len -= 1) {
        const combined = segments.slice(i, i + len).join('');
        const resolved = resolveJapaneseLemma(combined, dictionary);
        if (dictionary.has(resolved) && (resolved !== combined || dictionary.has(combined))) {
          surface = combined;
          lemma = resolved;
          step = len;
          break;
        }
      }
    }

    const dict =
      lookupCommonWordGloss(surface, 'ja', nativeLang) ??
      lookupCommonWordGloss(lemma, 'ja', nativeLang);
    const due = dueCards?.get(lemma) ?? dueCards?.get(surface);
    out.push({
      surface,
      lemma,
      reading: dict?.reading || due?.reading || '',
      gloss: dict?.gloss || due?.gloss || '',
    });
    i += step;
  }
  return out;
}

const wordSegmenters: Partial<Record<TargetLang, Intl.Segmenter | null>> = {};

function getWordSegmenter(lang: TargetLang): Intl.Segmenter | null {
  if (lang === 'zh') return zhSegmenter;
  if (lang === 'ja') return jaSegmenter;
  if (lang in wordSegmenters) {
    return wordSegmenters[lang] ?? null;
  }
  const seg =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(lang, { granularity: 'word' })
      : null;
  wordSegmenters[lang] = seg;
  return seg;
}

function tokenizeWhitespaceTranslated(
  text: string,
  targetLang: 'ko' | 'es' | 'en',
  nativeLang: NativeLang,
  dictionary: ReadonlySet<string>,
  dueCards?: ReadonlyMap<string, DueCardEntry>,
): RawTranslatedToken[] {
  const seg = getWordSegmenter(targetLang);
  const rawSegments = seg
    ? segmentFallbackSlice(text, seg)
    : text.split(/(\s+|[.,!?;:'"()[\]«»—–-])/).filter(Boolean);

  const normalizeCase = targetLang === 'es' || targetLang === 'en';
  const resolver =
    targetLang === 'ko'
      ? resolveKoreanLemma
      : targetLang === 'es'
        ? resolveSpanishLemma
        : resolveEnglishLemma;

  const out: RawTranslatedToken[] = [];
  for (const raw of rawSegments) {
    const clean = raw.trim();
    if (isIgnorableSegment(clean)) continue;
    const normalized = normalizeCase ? clean.toLowerCase() : clean;
    const lemma = resolver(normalized, dictionary) || normalized;
    const dict =
      lookupCommonWordGloss(clean, targetLang, nativeLang) ??
      lookupCommonWordGloss(lemma, targetLang, nativeLang);
    const due = dueCards?.get(lemma) ?? dueCards?.get(normalized) ?? dueCards?.get(clean);
    out.push({
      surface: clean,
      lemma,
      reading: dict?.reading || due?.reading || '',
      gloss: dict?.gloss || due?.gloss || '',
    });
  }
  return out;
}

/**
 * Tokenizes a translated target-language sentence locally using built-in lexicons,
 * `Intl.Segmenter`, and the learner's known/due vocabulary so LLMs only output translated text.
 */
export function tokenizeTranslatedSentence(input: {
  text: string;
  targetLang: TargetLang;
  nativeLang: NativeLang;
  knownWords?: ReadonlySet<string>;
  dueCards?: ReadonlyMap<string, DueCardEntry>;
}): RawTranslatedToken[] {
  const trimmed = input.text.trim();
  if (!trimmed) {
    return [];
  }
  const dictionary = buildCombinedDictionary(input.targetLang, input.knownWords, input.dueCards);
  switch (input.targetLang) {
    case 'ja':
      return tokenizeJapaneseTranslated(trimmed, input.nativeLang, dictionary, input.dueCards);
    case 'zh':
      return tokenizeChineseTranslated(trimmed, input.nativeLang, dictionary, input.dueCards);
    case 'ko':
    case 'es':
    case 'en':
      return tokenizeWhitespaceTranslated(
        trimmed,
        input.targetLang,
        input.nativeLang,
        dictionary,
        input.dueCards,
      );
  }
}
