import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addKnownWord,
  getKnownWordsSet,
  getL1CacheCount,
  openInlayDb,
  putL1Cache,
  type InlayDB,
} from '../shared/db.js';
import { DEFAULT_SETTINGS, saveSettings, type StorageAreaLike } from '../shared/settings.js';
import type { ExtensionMessage } from '../shared/types.js';
import { makeMemoryStorage } from '../test-support/memory-storage.js';
import { handleExtensionMessage } from './index.js';
import {
  authorizeForSettings,
  authorizeMessageType,
  classifyMessageSender,
  type MessageSenderContext,
} from './sender-gate.js';

const EXTENSION_ORIGIN = 'chrome-extension://abcdefghijklmnop/';
const PAGE: MessageSenderContext = { kind: 'content_script', hostname: 'example.com' };

const viewportMessage: ExtensionMessage = {
  type: 'PROCESS_VIEWPORT',
  payload: {
    pageLang: 'en',
    targetLang: 'zh',
    depth: 1,
    style: 'literal',
    level: 'none',
    blocks: [{ blockId: 'b0', text: 'She walked into the bank.' }],
  },
};

/** Messages that read or change all of a user's data, or spend their API keys. */
const PRIVILEGED_MESSAGES: ExtensionMessage[] = [
  { type: 'EXPORT_BACKUP' },
  { type: 'IMPORT_BACKUP', payload: { json: '{}' } },
  { type: 'CLEAR_L1_CACHE' },
  { type: 'REMOVE_KNOWN_WORD', payload: { targetLang: 'zh', lemma: '咖啡' } },
];

describe('classifyMessageSender', () => {
  it.each([
    [{ url: `${EXTENSION_ORIGIN}options.html` }, { kind: 'extension_page' }],
    [{ url: `${EXTENSION_ORIGIN}popup.html` }, { kind: 'extension_page' }],
    [{ url: 'https://news.example.com/a' }, { kind: 'content_script', hostname: 'news.example.com' }],
    // A page that embeds the extension id in its own path is still a web page.
    [
      { url: `https://evil.example/${EXTENSION_ORIGIN}options.html` },
      { kind: 'content_script', hostname: 'evil.example' },
    ],
    [{}, { kind: 'content_script', hostname: '' }],
    [{ url: 'not a url' }, { kind: 'content_script', hostname: '' }],
  ] as const)('classifies %o', (sender, expected) => {
    expect(classifyMessageSender(sender, EXTENSION_ORIGIN)).toEqual(expected);
  });
});

describe('sender gate policy', () => {
  it.each(PRIVILEGED_MESSAGES.map((m) => [m.type, m] as const))(
    'refuses %s from a web page but not from Inlay itself',
    (_type, msg) => {
      expect(authorizeMessageType(msg, PAGE)?.code).toBe('forbidden');
      expect(authorizeMessageType(msg, { kind: 'extension_page' })).toBeUndefined();
      expect(authorizeMessageType(msg, { kind: 'in_process' })).toBeUndefined();
    },
  );

  it('lets a web page run the work content scripts do', () => {
    expect(authorizeMessageType(viewportMessage, PAGE)).toBeUndefined();
    expect(authorizeForSettings(viewportMessage, PAGE, DEFAULT_SETTINGS)).toBeUndefined();
  });

  it.each([
    ['a disabled host', { disabledHosts: ['example.com'] }, 'docs.example.com'],
    ['Inlay turned off', { enabled: false }, 'news.test'],
    ['an unknown sender host', {}, ''],
  ])('refuses PROCESS_VIEWPORT on %s', (_name, patch, hostname) => {
    const settings = { ...DEFAULT_SETTINGS, ...patch };
    const sender: MessageSenderContext = { kind: 'content_script', hostname };
    expect(authorizeForSettings(viewportMessage, sender, settings)?.code).toBe('forbidden');
    // Inlay's own pages are never host-gated.
    expect(authorizeForSettings(viewportMessage, { kind: 'extension_page' }, settings)).toBeUndefined();
  });
});

describe('sender gate through the message router', () => {
  let dbCounter = 0;

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  async function setup(): Promise<{ db: InlayDB; storage: StorageAreaLike }> {
    dbCounter += 1;
    const storage = makeMemoryStorage();
    const db = await openInlayDb({ dbName: `inlay_sender_gate_${dbCounter}`, storage });
    return { db, storage };
  }

  it('leaves data untouched when a web page asks for a privileged change', async () => {
    const { db, storage } = await setup();
    await addKnownWord(db, { targetLang: 'zh', lemma: '咖啡', source: 'manual' });
    await putL1Cache(db, { cacheKey: 'k', kind: 'wsd', value: { ok: true } });

    for (const msg of PRIVILEGED_MESSAGES) {
      const res = await handleExtensionMessage(msg, { db, storage, sender: PAGE });
      expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }

    expect(await getKnownWordsSet(db, 'zh')).toEqual(new Set(['咖啡']));
    expect(await getL1CacheCount(db)).toBe(1);
  });

  it('refuses before the database is opened', async () => {
    const storage = makeMemoryStorage();
    const res = await handleExtensionMessage({ type: 'EXPORT_BACKUP' }, { storage, sender: PAGE });
    expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect((await indexedDB.databases()).map((info) => info.name)).not.toContain('inlay_db');
  });

  it('still allows privileged messages from extension pages', async () => {
    const { db, storage } = await setup();
    const res = await handleExtensionMessage(
      { type: 'CLEAR_L1_CACHE' },
      { db, storage, sender: { kind: 'extension_page' } },
    );
    expect(res.ok).toBe(true);
  });

  it('refuses PROCESS_VIEWPORT on a disabled site using the stored settings', async () => {
    const { db, storage } = await setup();
    await saveSettings({ ...DEFAULT_SETTINGS, disabledHosts: ['example.com'] }, storage);
    const res = await handleExtensionMessage(viewportMessage, { db, storage, sender: PAGE });
    expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });
});
