import { describe, expect, it, vi } from 'vitest';
import { createLocalPackFetch } from '../test-support/local-pack-fetch.mjs';
import { sha256Hex } from './db.js';
import { InlayInvariantError } from './errors.js';
import { createPackLoader } from './pack-loader.js';
import {
  CorePackV2Schema,
  PackManifestV2Schema,
  PairPackV2Schema,
  ReversePairPackV2Schema,
  type CorePackV2,
  type PackManifestV2,
  type PairPackV2,
  type ReversePairPackV2,
} from './pack-schema.js';

function makeValidCore(): CorePackV2 {
  return {
    v: 2,
    lang: 'ja',
    levels: ['jlpt_n5', 'jlpt_n4', 'jlpt_n3', 'jlpt_n2', 'jlpt_n1'],
    items: [
      ['天気', 'てんき', 0, 'n', 'weather'],
      ['安全', 'あんぜん', 1, 'a,n', 'safe; safety'],
      ['金庫', 'きんこ', 2, 'n', 'vault; safe'],
      ['しかし', '', 0, '', 'however / but'],
    ],
  };
}

function makeValidPair(): PairPackV2 {
  return {
    v: 2,
    src: 'en',
    tgt: 'ja',
    entries: {
      weather: [1, [['n', 'state of atmosphere', [0], 1]]],
      safe: [
        0,
        [
          ['a', 'not in danger', [1], 1],
          ['n', 'strongbox', [2], 1],
        ],
      ],
    },
  };
}

function makeValidReverse(): ReversePairPackV2 {
  return {
    v: 2,
    src: 'ja',
    tgt: 'en',
    entries: {
      天気: [['n', 'weather', 'state of atmosphere']],
    },
  };
}

async function gzipUtf8(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  }).pipeThrough(new CompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function packAsset(obj: unknown, file: string) {
  const rawJson = JSON.stringify(obj);
  const rawBytes = new TextEncoder().encode(rawJson);
  const gz = await gzipUtf8(rawJson);
  const sha256 = sha256Hex(rawJson);
  return {
    rawBytes,
    gz,
    entry: {
      version: sha256.slice(0, 12),
      file,
      sha256,
      rawBytes: rawBytes.byteLength,
      gzBytes: gz.byteLength,
      itemCount: 1,
    },
  };
}

function toBody(bytes: Uint8Array): BodyInit {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('pack-schema & pack-loader', () => {
  it('validates real bundled pack-manifest.json and public/packs/*.json.gz via createPackLoader', async () => {
    const loader = createPackLoader({
      getUrl: (relPath) => relPath,
      fetchImpl: createLocalPackFetch(),
    });

    const fwd = await loader.load('en', 'ja');
    expect(fwd?.kind).toBe('forward');
    if (fwd?.kind !== 'forward') throw new Error('Expected forward pack');
    expect(fwd.core.items.length).toBeGreaterThanOrEqual(7500);
    expect(Object.keys(fwd.pair.entries).length).toBeGreaterThan(5000);
    expect(fwd.coreIdByLemma.get('観光')).toBeTypeOf('number');

    const rev = await loader.load('ja', 'en');
    expect(rev?.kind).toBe('reverse');
    if (rev?.kind !== 'reverse') throw new Error('Expected reverse pack');
    expect(rev.reverse.entries['銀行']?.some((s) => s[1] === 'bank')).toBe(true);

    // Unbundled language pairs & same-language pairs return null without throwing
    expect(await loader.load('en', 'zh')).toBeNull();
    expect(await loader.load('en', 'en')).toBeNull();
  });

  it('rejects malformed pack schemas at boundary', () => {
    expect(CorePackV2Schema.safeParse({ v: 1, lang: 'ja', levels: ['n5'], items: [] }).success).toBe(false);
    expect(PairPackV2Schema.safeParse({ v: 2, src: 'en', tgt: 'ja', entries: { bad: [2, []] } }).success).toBe(false);
    expect(
      ReversePairPackV2Schema.safeParse({ v: 2, src: 'ja', tgt: 'en', entries: { 天気: [['', 'weather', 'g']] } })
        .success,
    ).toBe(false);
    expect(
      PackManifestV2Schema.safeParse({
        v: 2,
        packs: {
          'core-ja': {
            version: '1',
            file: 'packs/core-ja.json.gz',
            sha256: 'not-a-hex-digest',
            rawBytes: 100,
            gzBytes: 50,
            itemCount: 1,
          },
        },
      }).success,
    ).toBe(false);
  });

  it('degrades cleanly on 404 missing pack asset and recovers on retry', async () => {
    const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
    const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');
    const manifest: PackManifestV2 = {
      v: 2,
      packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry },
    };

    let failNext = true;
    const loader = createPackLoader({
      manifest,
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) => {
        if (failNext) return new Response(null, { status: 404 });
        const path = String(url);
        if (path.includes('core-ja')) return new Response(toBody(core.gz), { status: 200 });
        return new Response(toBody(pair.gz), { status: 200 });
      }) as typeof fetch,
    });

    expect(await loader.load('en', 'ja')).toBeNull();
    failNext = false;
    const recovered = await loader.load('en', 'ja');
    expect(recovered?.kind).toBe('forward');
  });

  it('aborts hung fetch when timeoutMs expires', async () => {
    vi.useFakeTimers();
    try {
      const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
      const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');
      const loader = createPackLoader({
        manifest: { v: 2, packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry } },
        timeoutMs: 25,
        getUrl: (rel) => rel,
        fetchImpl: ((_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
            });
          })) as typeof fetch,
      });

      const pending = loader.load('en', 'ja');
      await vi.advanceTimersByTimeAsync(30);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects corrupt gzip streams cleanly', async () => {
    const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
    const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');
    const loader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry } },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) => {
        if (String(url).includes('core-ja')) {
          return new Response(toBody(new Uint8Array([0xff, 0x00, 0x42, 0x99])), { status: 200 });
        }
        return new Response(toBody(pair.gz), { status: 200 });
      }) as typeof fetch,
    });

    expect(await loader.load('en', 'ja')).toBeNull();
  });

  it('aborts gzip bombs exceeding maxRawBytes before JSON.parse', async () => {
    const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
    const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');
    const loader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry } },
      maxRawBytes: 64,
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) =>
        new Response(toBody(String(url).includes('core-ja') ? core.gz : pair.gz), { status: 200 })) as typeof fetch,
    });

    expect(await loader.load('en', 'ja')).toBeNull();
  });

  it('rejects SHA-256 tampered payload before parsing JSON', async () => {
    const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
    const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');
    const tamperedGz = await gzipUtf8(JSON.stringify({ ...makeValidCore(), lang: 'xx' }));

    const loader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry } },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) =>
        new Response(toBody(String(url).includes('core-ja') ? tamperedGz : pair.gz), { status: 200 })) as typeof fetch,
    });

    expect(await loader.load('en', 'ja')).toBeNull();
  });

  it('throws InlayInvariantError when targetId exceeds core.items bounds', async () => {
    const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
    const brokenPairObj: PairPackV2 = {
      v: 2,
      src: 'en',
      tgt: 'ja',
      entries: {
        weather: [1, [['n', 'broken', [999], 1]]],
      },
    };
    const pair = await packAsset(brokenPairObj, 'packs/en-to-ja.json.gz');

    const loader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry } },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) =>
        new Response(toBody(String(url).includes('core-ja') ? core.gz : pair.gz), { status: 200 })) as typeof fetch,
    });

    await expect(loader.load('en', 'ja')).rejects.toBeInstanceOf(InlayInvariantError);
  });

  it('rejects language mismatches and out-of-bounds levelIdx, and tracks only reachableCoreLemmas', async () => {
    const validCore = makeValidCore(); // item 3 ('しかし') has no entry in pair
    const core = await packAsset(validCore, 'packs/core-ja.json.gz');
    const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');

    const loader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry } },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) =>
        new Response(toBody(String(url).includes('core-ja') ? core.gz : pair.gz), { status: 200 })) as typeof fetch,
    });

    const loaded = await loader.load('en', 'ja');
    expect(loaded?.kind).toBe('forward');
    if (loaded?.kind === 'forward') {
      expect(loaded.coreIdByLemma.has('しかし')).toBe(true);
      expect(loaded.reachableCoreLemmas.has('天気')).toBe(true);
      expect(loaded.reachableCoreLemmas.has('しかし')).toBe(false);
    }

    // Wrong target language metadata inside core pack -> rejected
    const wrongLangCore = await packAsset({ ...validCore, lang: 'zh' }, 'packs/core-ja.json.gz');
    const badLangLoader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': wrongLangCore.entry, 'en-to-ja': pair.entry } },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) =>
        new Response(toBody(String(url).includes('core-ja') ? wrongLangCore.gz : pair.gz), { status: 200 })) as typeof fetch,
    });
    expect(await badLangLoader.load('en', 'ja')).toBeNull();

    // Out-of-bounds levelIdx -> throws InlayInvariantError
    const badLevelCore = await packAsset(
      { ...validCore, items: [['天気', 'てんき', 99, 'n', 'weather']] },
      'packs/core-ja.json.gz',
    );
    const badLevelPair = await packAsset(
      { v: 2, src: 'en', tgt: 'ja', entries: { weather: [1, [['n', 'w', [0], 1]]] } },
      'packs/en-to-ja.json.gz',
    );
    const badLevelLoader = createPackLoader({
      manifest: { v: 2, packs: { 'core-ja': badLevelCore.entry, 'en-to-ja': badLevelPair.entry } },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) =>
        new Response(toBody(String(url).includes('core-ja') ? badLevelCore.gz : badLevelPair.gz), { status: 200 })) as typeof fetch,
    });
    await expect(badLevelLoader.load('en', 'ja')).rejects.toBeInstanceOf(InlayInvariantError);
  });

  it('deduplicates concurrent cold-start requests with deferred gate, respects clear() mid-load, and evicts stale pair on switch', async () => {
    const core = await packAsset(makeValidCore(), 'packs/core-ja.json.gz');
    const pair = await packAsset(makeValidPair(), 'packs/en-to-ja.json.gz');
    const rev = await packAsset(makeValidReverse(), 'packs/ja-to-en.json.gz');

    let gateResolve: (() => void) | null = null;
    const gate = new Promise<void>((r) => {
      gateResolve = r;
    });
    let fetchCount = 0;
    const loader = createPackLoader({
      manifest: {
        v: 2,
        packs: { 'core-ja': core.entry, 'en-to-ja': pair.entry, 'ja-to-en': rev.entry },
      },
      getUrl: (rel) => rel,
      fetchImpl: (async (url: string | URL | Request) => {
        fetchCount += 1;
        await gate;
        const p = String(url);
        if (p.includes('core-ja')) return new Response(toBody(core.gz), { status: 200 });
        if (p.includes('en-to-ja')) return new Response(toBody(pair.gz), { status: 200 });
        return new Response(toBody(rev.gz), { status: 200 });
      }) as typeof fetch,
    });

    const p1 = loader.load('en', 'ja');
    const p2 = loader.load('en', 'ja');
    const p3 = loader.load('en', 'ja');
    gateResolve!();
    const [a, b, c] = await Promise.all([p1, p2, p3]);
    expect(fetchCount).toBe(2); // 1x core-ja + 1x en-to-ja only
    expect(a).toBe(b);
    expect(b).toBe(c);

    // Switching pair evicts previous active pair; returning to en->ja reloads once
    const r = await loader.load('ja', 'en');
    expect(r?.kind).toBe('reverse');
    expect(fetchCount).toBe(3);

    await loader.load('en', 'ja');
    expect(fetchCount).toBe(5);

    // clear() invalidates any active & in-flight state without corrupting next load
    loader.clear();
    await loader.load('ja', 'en');
    expect(fetchCount).toBe(6);
  });
});
