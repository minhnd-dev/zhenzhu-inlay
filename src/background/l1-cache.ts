import { z } from 'zod';
import { type RawTranslatedToken } from '../core/i1-evaluator.js';
import { getL1CacheValue, putL1Cache, sha256Hex, type InlayDB } from '../shared/db.js';
import { assertInvariant } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import {
  SpanReplacementSchema,
  type DueCardEntry,
  type L1CacheEntry,
  type ImmersionDepth,
  type NativeLang,
  type ProficiencyLevel,
  type SourceLang,
  type SpanReplacement,
  type TargetLang,
  type TranslationStyle,
} from '../shared/types.js';

/**
 * Part of every cache key. Bump it whenever a cached value's shape changes, or the bundled lexicons
 * change a word's senses (cached Word-mode answers name a sense), so a new release never reads
 * entries an older one wrote (they age out through the TTL and LRU eviction).
 */
const L1_CACHE_KEY_VERSION = 'v4';

export interface CachedSentenceTranslation {
  sentenceId: string;
  sourceSentence: string;
  targetSentence: string;
  triageScore: number;
  tokens: RawTranslatedToken[];
}

export interface CachedExtractedPhrase {
  spanId: string;
  start: number;
  end: number;
  matchedText: string;
  translated: string;
  reading: string;
  gloss: string;
  tokens: RawTranslatedToken[];
}

export interface CachedWsdEntry {
  /** wordDecisionKey of every ambiguous word the model answered (replace or skip). */
  decided: string[];
  spans: SpanReplacement[];
}

const RawTranslatedTokenSchema: z.ZodType<RawTranslatedToken> = z.object({
  surface: z.string(),
  lemma: z.string(),
  reading: z.string(),
  gloss: z.string(),
});

export const CachedSentenceTranslationsSchema: z.ZodType<CachedSentenceTranslation[]> = z.array(
  z.object({
    sentenceId: z.string(),
    sourceSentence: z.string(),
    targetSentence: z.string(),
    triageScore: z.number().finite(),
    tokens: z.array(RawTranslatedTokenSchema),
  }),
);

export const CachedExtractedPhrasesSchema: z.ZodType<CachedExtractedPhrase[]> = z.array(
  z.object({
    spanId: z.string(),
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    matchedText: z.string(),
    translated: z.string(),
    reading: z.string(),
    gloss: z.string(),
    tokens: z.array(RawTranslatedTokenSchema),
  }),
);

export const CachedWsdEntrySchema: z.ZodType<CachedWsdEntry> = z
  .object({
    decided: z.array(z.string()),
    spans: z.array(SpanReplacementSchema),
  })
  .refine((entry) => entry.spans.every((s) => s.lemma.trim().length > 0), {
    message: 'WSD cached span lemma must be non-empty',
  });

function normalizeCacheText(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export function makePersonalLexiconSignature(cards: readonly DueCardEntry[]): string {
  const items = cards
    .filter((c) => c.gloss.trim().length > 0)
    .map((c) => `${c.lemma}:${c.gloss.trim()}`)
    .sort();
  if (items.length === 0) {
    return '0';
  }
  return sha256Hex(items.join('\n')).slice(0, 12);
}

export function makeWsdCacheKey(
  targetLang: TargetLang,
  pageLang: SourceLang,
  nativeLang: NativeLang,
  depth: ImmersionDepth,
  level: ProficiencyLevel,
  personalSig: string,
  text: string,
  packVersionHash: string = 'core',
): string {
  return `wsd:${L1_CACHE_KEY_VERSION}:${packVersionHash}:${targetLang}:${pageLang}:${nativeLang}:${depth}:${level}:${personalSig}:${sha256Hex(normalizeCacheText(text))}`;
}

export function makeImmerseCacheKey(
  targetLang: TargetLang,
  pageLang: SourceLang,
  nativeLang: NativeLang,
  depth: ImmersionDepth,
  style: TranslationStyle,
  level: ProficiencyLevel,
  text: string,
): string {
  return `immerse:${L1_CACHE_KEY_VERSION}:${targetLang}:${pageLang}:${nativeLang}:${depth}:${style}:${level}:${sha256Hex(normalizeCacheText(text))}`;
}

export function makePhraseCacheKey(
  targetLang: TargetLang,
  pageLang: SourceLang,
  nativeLang: NativeLang,
  depth: ImmersionDepth,
  level: ProficiencyLevel,
  text: string,
): string {
  return `phrase:${L1_CACHE_KEY_VERSION}:${targetLang}:${pageLang}:${nativeLang}:${depth}:${level}:${sha256Hex(normalizeCacheText(text))}`;
}

/*
 * The L1 cache only saves repeat paid calls; it never holds the only copy of anything. So a read
 * that fails is a miss and a write that fails is skipped: a broken cache must never fail a viewport,
 * least of all after its model calls were already paid for.
 */

/** The error's name only (QuotaExceededError, UnknownError…); DOMException is not always an Error. */
function errorName(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'name' in err && typeof err.name === 'string') {
    return err.name;
  }
  return typeof err;
}

/** Reads a cached value; any storage failure is logged and reported as a miss. */
export async function readCachedValue<T>(
  db: InlayDB,
  cacheKey: string,
  schema: z.ZodType<T>,
  nowMs: number,
): Promise<T | null> {
  try {
    return await getL1CacheValue(db, cacheKey, schema, nowMs);
  } catch (err) {
    logger.warn('l1_cache.read_failed', { errorName: errorName(err) });
    return null;
  }
}

/**
 * Stores a value under the schema it will be read back with, so nothing is written that the next
 * read would throw away (and pay for again). A storage failure is logged and the write skipped.
 */
export async function writeCachedValue<T>(
  db: InlayDB,
  entry: { cacheKey: string; kind: L1CacheEntry['kind']; schema: z.ZodType<T>; value: T },
  nowMs: number,
): Promise<void> {
  assertInvariant(
    entry.schema.safeParse(entry.value).success,
    `L1 cache ${entry.kind} value does not match its read schema`,
  );
  try {
    await putL1Cache(db, { cacheKey: entry.cacheKey, kind: entry.kind, value: entry.value }, nowMs);
  } catch (err) {
    logger.warn('l1_cache.write_failed', { kind: entry.kind, errorName: errorName(err) });
  }
}
