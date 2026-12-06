import { z } from 'zod';
import { ProficiencyLevelSchema, SourceLangSchema, TargetLangSchema } from './types.js';

/** Maximum decompressed byte length accepted from any single pack (4 MiB). */
export const PACK_MAX_RAW_BYTES = 4_194_304;
/** Maximum gzipped byte length accepted for a single pack (1 MiB). */
export const PACK_MAX_GZIP_BYTES = 1_048_576;
/** Bounded timeout for loading local extension pack assets. */
export const PACK_LOAD_TIMEOUT_MS = 5_000;
/** Hard cap matching `MAX_SENSES_PER_SPAN` in WSD providers. */
export const PACK_MAX_SENSES_PER_ENTRY = 8;
/** Maximum items allowed in a single core vocabulary pack. */
export const PACK_MAX_CORE_ITEMS = 20_000;
/** Maximum candidate target indices stored per concept sense (verifiedMask fits 30 bits). */
export const PACK_MAX_TARGETS_PER_SENSE = 30;

export const PackPosSchema = z.enum(['n', 'v', 'a', 'r']);
export type PackPos = z.infer<typeof PackPosSchema>;

/**
 * Core target-language entry tuple:
 * `[lemma, reading, levelIdx, posStr, glossEn]`
 */
export const PackCoreItemSchema = z.tuple([
  z.string().min(1).max(64),
  z.string().max(64),
  z.number().int().min(0),
  z.string().max(16),
  z.string().min(1).max(120),
]);
export type PackCoreItem = z.infer<typeof PackCoreItemSchema>;

export const CorePackV2Schema = z.object({
  v: z.literal(2),
  lang: TargetLangSchema,
  levels: z.array(ProficiencyLevelSchema).min(1).max(10),
  items: z.array(PackCoreItemSchema).min(1).max(PACK_MAX_CORE_ITEMS),
});
export type CorePackV2 = z.infer<typeof CorePackV2Schema>;

/**
 * Forward concept sense tuple:
 * `[pos, gloss, targetIds, verifiedMask]`
 */
export const PackSenseSchema = z.tuple([
  PackPosSchema,
  z.string().max(120),
  z.array(z.number().int().min(0)).min(1).max(PACK_MAX_TARGETS_PER_SENSE),
  z.number().int().min(0),
]);
export type PackSense = z.infer<typeof PackSenseSchema>;

export const PackSafeFlagSchema = z.union([z.literal(0), z.literal(1)]);

export const PairEntrySchema = z.union([
  z.tuple([PackSafeFlagSchema, z.array(PackSenseSchema).min(1).max(PACK_MAX_SENSES_PER_ENTRY)]),
  z.tuple([
    PackSafeFlagSchema,
    z.array(PackSenseSchema).min(1).max(PACK_MAX_SENSES_PER_ENTRY),
    z.array(z.string().max(120)).max(4),
  ]),
]);
export type PairEntry = z.infer<typeof PairEntrySchema>;

export const PairPackV2Schema = z.object({
  v: z.literal(2),
  src: SourceLangSchema,
  tgt: TargetLangSchema,
  entries: z.record(z.string().min(1).max(64), PairEntrySchema),
});
export type PairPackV2 = z.infer<typeof PairPackV2Schema>;

/**
 * Reverse pair sense tuple:
 * `[pos, enLemma, gloss]`
 */
export const ReverseSenseSchema = z.tuple([
  PackPosSchema,
  z.string().min(1).max(64),
  z.string().max(120),
]);
export type ReverseSense = z.infer<typeof ReverseSenseSchema>;

export const ReversePairPackV2Schema = z.object({
  v: z.literal(2),
  src: SourceLangSchema,
  tgt: TargetLangSchema,
  entries: z.record(
    z.string().min(1).max(64),
    z.array(ReverseSenseSchema).min(1).max(PACK_MAX_SENSES_PER_ENTRY),
  ),
});
export type ReversePairPackV2 = z.infer<typeof ReversePairPackV2Schema>;

export const PackManifestEntrySchema = z.object({
  version: z.string().min(1).max(32),
  file: z.string().regex(/^packs\/[a-z0-9._-]+\.json\.gz$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  rawBytes: z.number().int().positive().max(PACK_MAX_RAW_BYTES),
  gzBytes: z.number().int().positive().max(PACK_MAX_GZIP_BYTES),
  itemCount: z.number().int().positive(),
});
export type PackManifestEntry = z.infer<typeof PackManifestEntrySchema>;

export const PackManifestV2Schema = z.object({
  v: z.literal(2),
  packs: z.record(z.string().min(1).max(32), PackManifestEntrySchema),
});
export type PackManifestV2 = z.infer<typeof PackManifestV2Schema>;
