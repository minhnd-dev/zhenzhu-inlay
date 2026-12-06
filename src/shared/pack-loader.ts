import type { z } from 'zod';
import rawManifestJson from './data/pack-manifest.json';
import { sha256Hex } from './db.js';
import { InlayInvariantError, assertInvariant, errorName } from './errors.js';
import { logger } from './logger.js';
import {
  PACK_LOAD_TIMEOUT_MS,
  PACK_MAX_GZIP_BYTES,
  PACK_MAX_RAW_BYTES,
  CorePackV2Schema,
  PackManifestV2Schema,
  PairPackV2Schema,
  ReversePairPackV2Schema,
  type CorePackV2,
  type PackManifestEntry,
  type PackManifestV2,
  type PairPackV2,
  type ReversePairPackV2,
} from './pack-schema.js';
import type { SourceLang, TargetLang } from './types.js';

export interface LoadedForwardPacks {
  kind: 'forward';
  sourceLang: SourceLang;
  targetLang: TargetLang;
  core: CorePackV2;
  pair: PairPackV2;
  /** Reverse lookup from core lemma to targetId for fast personal card integration. */
  coreIdByLemma: ReadonlyMap<string, number>;
  /** Target lemmas actually reachable from at least one entry in `pair`. */
  reachableCoreLemmas: ReadonlySet<string>;
  packVersionHash: string;
}

export interface LoadedReversePacks {
  kind: 'reverse';
  sourceLang: SourceLang;
  targetLang: TargetLang;
  reverse: ReversePairPackV2;
  packVersionHash: string;
}

export type LoadedLanguagePacks = LoadedForwardPacks | LoadedReversePacks;

export interface PackLoaderDeps {
  manifest?: PackManifestV2;
  getUrl?: (relPath: string) => string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRawBytes?: number;
  maxGzipBytes?: number;
}

const COMPILED_MANIFEST: PackManifestV2 = PackManifestV2Schema.parse(rawManifestJson);

function defaultGetUrl(relPath: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(relPath);
  }
  return relPath;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return sha256Hex(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  stageOnExceed: 'size_limit',
  packId: string,
): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        logger.warn('dict_pack.load_failed', { packId, stage: stageOnExceed, errorName: 'RangeError' });
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function gunzipBounded(
  gzBytes: Uint8Array,
  maxRawBytes: number,
  packId: string,
): Promise<Uint8Array | null> {
  try {
    const gzCopy = new Uint8Array(gzBytes.byteLength);
    gzCopy.set(gzBytes);
    const sourceStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(gzCopy);
        controller.close();
      },
    });
    const decompressedStream = sourceStream.pipeThrough(
      new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>,
    );
    return await readStreamWithLimit(decompressedStream, maxRawBytes, 'size_limit', packId);
  } catch (err) {
    logger.warn('dict_pack.load_failed', { packId, stage: 'gunzip', errorName: errorName(err) });
    return null;
  }
}

export interface PackLoader {
  load(sourceLang: SourceLang, targetLang: TargetLang): Promise<LoadedLanguagePacks | null>;
  clear(): void;
}

/**
 * Creates a bounded, single-flight dictionary pack loader that retains at most one active pair.
 */
export function createPackLoader(deps: PackLoaderDeps = {}): PackLoader {
  const manifest = deps.manifest ?? COMPILED_MANIFEST;
  const getUrl = deps.getUrl ?? defaultGetUrl;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? PACK_LOAD_TIMEOUT_MS;
  const maxRawBytes = deps.maxRawBytes ?? PACK_MAX_RAW_BYTES;
  const maxGzipBytes = deps.maxGzipBytes ?? PACK_MAX_GZIP_BYTES;

  let generation = 0;
  let activeKey: string | null = null;
  let activeValue: LoadedLanguagePacks | null = null;
  const inFlight = new Map<string, Promise<LoadedLanguagePacks | null>>();

  async function fetchAndVerifyPack<T>(
    packId: string,
    entry: PackManifestEntry,
    schema: z.ZodType<T>,
  ): Promise<{ data: T; gzBytes: number; rawBytes: number } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException('Pack load timeout', 'TimeoutError'));
    }, timeoutMs);

    let gzBytes: Uint8Array | null = null;
    try {
      const url = getUrl(entry.file);
      const res = await fetchImpl(url, { signal: controller.signal });
      if (!res.ok) {
        logger.warn('dict_pack.load_failed', {
          packId,
          stage: 'fetch',
          errorName: `Http${res.status}`,
        });
        return null;
      }

      const contentLenHeader = res.headers.get('content-length');
      if (contentLenHeader) {
        const parsedLen = Number(contentLenHeader);
        if (Number.isFinite(parsedLen) && parsedLen > maxGzipBytes) {
          logger.warn('dict_pack.load_failed', { packId, stage: 'size_limit', errorName: 'RangeError' });
          return null;
        }
      }

      if (res.body) {
        gzBytes = await readStreamWithLimit(res.body, maxGzipBytes, 'size_limit', packId);
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > maxGzipBytes) {
          logger.warn('dict_pack.load_failed', { packId, stage: 'size_limit', errorName: 'RangeError' });
          return null;
        }
        gzBytes = buf;
      }
      if (!gzBytes) return null;
    } catch (err) {
      logger.warn('dict_pack.load_failed', { packId, stage: 'fetch', errorName: errorName(err) });
      return null;
    } finally {
      clearTimeout(timer);
    }

    const rawBytes = await gunzipBounded(gzBytes, maxRawBytes, packId);
    if (!rawBytes) return null;

    let actualSha: string;
    let jsonText: string;
    try {
      actualSha = await computeSha256Hex(rawBytes);
      jsonText = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
    } catch (err) {
      logger.warn('dict_pack.load_failed', { packId, stage: 'parse', errorName: errorName(err) });
      return null;
    }

    if (actualSha !== entry.sha256 || rawBytes.byteLength !== entry.rawBytes) {
      logger.error('dict_pack.integrity_failed', { packId, reason: 'sha256_mismatch' });
      return null;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(jsonText);
    } catch (err) {
      logger.warn('dict_pack.load_failed', { packId, stage: 'parse', errorName: errorName(err) });
      return null;
    }

    const checked = schema.safeParse(parsedJson);
    if (!checked.success) {
      logger.warn('dict_pack.load_failed', { packId, stage: 'parse', errorName: 'ZodError' });
      return null;
    }

    return {
      data: checked.data,
      gzBytes: gzBytes.byteLength,
      rawBytes: rawBytes.byteLength,
    };
  }

  async function loadUncached(
    sourceLang: SourceLang,
    targetLang: TargetLang,
  ): Promise<LoadedLanguagePacks | null> {
    if ((sourceLang as string) === (targetLang as string)) return null;

    const coreId = `core-${targetLang}`;
    const pairId = `${sourceLang}-to-${targetLang}`;
    const coreEntry = manifest.packs[coreId];
    const pairEntry = manifest.packs[pairId];

    // Forward pair (e.g. en -> ja): requires core-{targetLang} + {sourceLang}-to-{targetLang}
    if (coreEntry && pairEntry) {
      const startedAt = Date.now();
      const [coreLoaded, pairLoaded] = await Promise.all([
        fetchAndVerifyPack(coreId, coreEntry, CorePackV2Schema),
        fetchAndVerifyPack(pairId, pairEntry, PairPackV2Schema),
      ]);
      if (!coreLoaded || !pairLoaded) return null;

      const core = coreLoaded.data;
      const pair = pairLoaded.data;

      if (core.lang !== targetLang) {
        logger.error('dict_pack.integrity_failed', { packId: coreId, reason: 'lang_mismatch' });
        return null;
      }
      if (pair.src !== sourceLang || pair.tgt !== targetLang) {
        logger.error('dict_pack.integrity_failed', { packId: pairId, reason: 'lang_mismatch' });
        return null;
      }

      const coreIdByLemma = new Map<string, number>();
      for (let i = 0; i < core.items.length; i += 1) {
        const item = core.items[i]!;
        if (!Number.isInteger(item[2]) || item[2] < 0 || item[2] >= core.levels.length) {
          logger.error('dict_pack.integrity_failed', { packId: coreId, reason: 'bounds' });
          assertInvariant(false, 'Pack item levelIdx out of core levels bounds');
        }
        coreIdByLemma.set(item[0], i);
      }

      // Pair invariant: every targetId referenced by pair concepts must point inside core.items.
      const reachableCoreLemmas = new Set<string>();
      for (const entry of Object.values(pair.entries)) {
        for (const sense of entry[1]) {
          for (const targetId of sense[2]) {
            if (!Number.isInteger(targetId) || targetId < 0 || targetId >= core.items.length) {
              logger.error('dict_pack.integrity_failed', { packId: pairId, reason: 'bounds' });
              assertInvariant(false, 'Pack targetId out of core bounds');
            }
            reachableCoreLemmas.add(core.items[targetId]![0]);
          }
        }
      }

      const packVersionHash = `${coreEntry.version.slice(0, 6)}_${pairEntry.version.slice(0, 6)}`;
      logger.info('dict_pack.loaded', {
        sourceLang,
        targetLang,
        packVersionHash,
        gzipBytes: coreLoaded.gzBytes + pairLoaded.gzBytes,
        rawBytes: coreLoaded.rawBytes + pairLoaded.rawBytes,
        coreItems: core.items.length,
        pairEntries: Object.keys(pair.entries).length,
        durationMs: Math.max(0, Date.now() - startedAt),
      });

      return {
        kind: 'forward',
        sourceLang,
        targetLang,
        core,
        pair,
        coreIdByLemma,
        reachableCoreLemmas,
        packVersionHash,
      };
    }

    // Reverse pair (e.g. ja -> en): requires {sourceLang}-to-{targetLang} reverse index
    if (!coreEntry && pairEntry) {
      const startedAt = Date.now();
      const revLoaded = await fetchAndVerifyPack(pairId, pairEntry, ReversePairPackV2Schema);
      if (!revLoaded) return null;

      if (revLoaded.data.src !== sourceLang || revLoaded.data.tgt !== targetLang) {
        logger.error('dict_pack.integrity_failed', { packId: pairId, reason: 'lang_mismatch' });
        return null;
      }

      const packVersionHash = pairEntry.version.slice(0, 8);
      logger.info('dict_pack.loaded', {
        sourceLang,
        targetLang,
        packVersionHash,
        gzipBytes: revLoaded.gzBytes,
        rawBytes: revLoaded.rawBytes,
        coreItems: 0,
        pairEntries: Object.keys(revLoaded.data.entries).length,
        durationMs: Math.max(0, Date.now() - startedAt),
      });

      return {
        kind: 'reverse',
        sourceLang,
        targetLang,
        reverse: revLoaded.data,
        packVersionHash,
      };
    }

    return null;
  }

  return {
    async load(sourceLang: SourceLang, targetLang: TargetLang): Promise<LoadedLanguagePacks | null> {
      const cacheKey = `${sourceLang}:${targetLang}`;
      if (activeKey === cacheKey && activeValue) {
        return activeValue;
      }

      const pending = inFlight.get(cacheKey);
      if (pending) {
        return pending;
      }

      const loadGen = generation;
      const promise = loadUncached(sourceLang, targetLang)
        .then((loaded) => {
          if (loaded && generation === loadGen) {
            // Retain only the active pair in memory unless invalidated by clear().
            activeKey = cacheKey;
            activeValue = loaded;
          }
          return loaded;
        })
        .catch((err) => {
          if (err instanceof InlayInvariantError) {
            throw err;
          }
          logger.warn('dict_pack.load_failed', {
            packId: `${sourceLang}-to-${targetLang}`,
            stage: 'fetch',
            errorName: errorName(err),
          });
          return null;
        })
        .finally(() => {
          if (inFlight.get(cacheKey) === promise) {
            inFlight.delete(cacheKey);
          }
        });

      inFlight.set(cacheKey, promise);
      return promise;
    },

    clear(): void {
      generation += 1;
      activeKey = null;
      activeValue = null;
      inFlight.clear();
    },
  };
}

const defaultLoader = createPackLoader();

/**
 * Loads active v2 dictionary packs for `(sourceLang, targetLang)`, or returns `null` when
 * no pack is bundled for that language pair or a non-fatal load failure occurs.
 */
export function loadLanguagePacks(
  sourceLang: SourceLang,
  targetLang: TargetLang,
): Promise<LoadedLanguagePacks | null> {
  return defaultLoader.load(sourceLang, targetLang);
}
