import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPendingSyncItems,
  getSyncQueueCount,
  openInlayDb,
  saveSentenceIdempotent,
} from '../shared/db.js';
import { pullAnkiVocab, pushQueuedAnkiItems } from './anki-connect.js';

describe('anki-connect & sync_queue fault injection', () => {
  let dbSeq = 0;

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  async function createDb() {
    dbSeq += 1;
    return openInlayDb({ dbName: `inlay_anki_test_${dbSeq}` });
  }

  it('fault injection: keeps items safely in sync_queue when AnkiConnect refuses connection', async () => {
    const db = await createDb();
    await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      sourceSentence: 'He went to the bank.',
      targetSentence: '他去了银行。',
      pageHost: 'example.com',
      enqueueAnki: true,
      createdAt: 1_000,
    });

    const refusedFetch: typeof fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch: connection refused');
    });

    const pushRes = await pushQueuedAnkiItems(db, 'Inlay', 'Basic', {
      fetchFn: refusedFetch,
      hasPermission: async () => true,
      nowFn: () => 2_000,
    });

    expect(pushRes).toEqual({ pushedNotes: 0, deferredCount: 1 });
    expect(await getSyncQueueCount(db)).toBe(1);
    const pendingAfter = await getPendingSyncItems(db, 100_000);
    expect(pendingAfter).toHaveLength(1);
    expect(pendingAfter[0]?.attempts).toBe(1);
    expect(pendingAfter[0]?.nextRetryAt).toBeGreaterThan(2_000);

    // Retry when Anki Desktop comes back online -> pushes cleanly without duplicate
    const okFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ result: 123456, error: null }), { status: 200 }),
    );
    const retryRes = await pushQueuedAnkiItems(db, 'Inlay', 'Basic', {
      fetchFn: okFetch,
      hasPermission: async () => true,
      nowFn: () => 60_000,
    });
    expect(retryRes).toEqual({ pushedNotes: 1, deferredCount: 0 });
    expect(await getSyncQueueCount(db)).toBe(0);

    db.close();
  });

  it('treats duplicate Anki note errors cleanly as already synced', async () => {
    const db = await createDb();
    await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '苹果',
      reading: 'píngguǒ',
      gloss: 'apple',
      sourceSentence: 'I ate an apple today.',
      targetSentence: '我今天吃了一个苹果。',
      pageHost: 'example.com',
      enqueueAnki: true,
      createdAt: 1_000,
    });

    const duplicateFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ result: null, error: 'cannot create note because it is a duplicate' }),
        { status: 200 },
      ),
    );

    const res = await pushQueuedAnkiItems(db, 'Inlay', 'Basic', {
      fetchFn: duplicateFetch,
      hasPermission: async () => true,
      nowFn: () => 2_000,
    });
    expect(res).toEqual({ pushedNotes: 0, deferredCount: 0 });
    expect(await getSyncQueueCount(db)).toBe(0);
    db.close();
  });

  it('rejects pullAnkiVocab with forbidden when optional localhost permission is not granted', async () => {
    await expect(
      pullAnkiVocab('Inlay', 'zh', { hasPermission: async () => false }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('HTML-escapes reading, gloss, and sentences before building Anki Back HTML field', async () => {
    const db = await createDb();
    await saveSentenceIdempotent(db, {
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng <script>alert(1)</script>',
      gloss: 'bank & "credit"',
      sourceSentence: '<b>Go</b> to bank\'s door.',
      targetSentence: '去<img src=x onerror=alert(2)>银行。',
      pageHost: 'example.com',
      enqueueAnki: true,
      createdAt: 1_000,
    });

    let capturedBody = '';
    const captureFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBody = String(init?.body ?? '');
      return new Response(JSON.stringify({ result: 99, error: null }), { status: 200 });
    });

    const res = await pushQueuedAnkiItems(db, 'Inlay', 'Basic', {
      fetchFn: captureFetch,
      hasPermission: async () => true,
      nowFn: () => 2_000,
    });
    expect(res).toEqual({ pushedNotes: 1, deferredCount: 0 });

    const parsed = JSON.parse(capturedBody) as {
      params: { note: { fields: { Front: string; Back: string } } };
    };
    const back = parsed.params.note.fields.Back;
    expect(back).not.toContain('<script>');
    expect(back).not.toContain('<img');
    expect(back).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(back).toContain('bank &amp; &quot;credit&quot;');
    expect(back).toContain('&lt;b&gt;Go&lt;/b&gt; to bank&#39;s door.');
    expect(back).toContain('<br>');

    db.close();
  });
});
