import 'fake-indexeddb/auto';
import {
  INLAY_CLOUD_SETTINGS,
  openTestDb,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import { MANAGED_CLOUD_BASE_URL } from '../shared/settings.js';
import { extractTurnstileTokenFromHash, isCloudTurnstileUrl } from '../shared/turnstile.js';
import { CLOUD_QUOTA_COOLDOWN_STORAGE_KEY } from './cloud-quota-cooldown.js';
import { handleExtensionMessage } from './index.js';
import { CLOUD_SESSION_STORAGE_KEY, CloudSessionSchema } from './providers/cloud-client.js';
import { classifyMessageSender } from './sender-gate.js';

describe('1-click Turnstile verification', () => {
  useFreshIndexedDb();

  it.each([
    {
      name: 'exact hosted turnstile URL',
      url: `${MANAGED_CLOUD_BASE_URL}/v1/auth/turnstile`,
      base: MANAGED_CLOUD_BASE_URL,
      want: true,
    },
    {
      name: 'hosted turnstile URL with hash token',
      url: `${MANAGED_CLOUD_BASE_URL}/v1/auth/turnstile#turnstile_token=tok_123`,
      base: MANAGED_CLOUD_BASE_URL,
      want: true,
    },
    {
      name: 'same origin wrong path',
      url: `${MANAGED_CLOUD_BASE_URL}/v1/wsd`,
      base: MANAGED_CLOUD_BASE_URL,
      want: false,
    },
    {
      name: 'wrong origin matching path',
      url: 'https://evil.example/v1/auth/turnstile',
      base: MANAGED_CLOUD_BASE_URL,
      want: false,
    },
    {
      name: 'empty URL',
      url: '',
      base: MANAGED_CLOUD_BASE_URL,
      want: false,
    },
  ])('isCloudTurnstileUrl ($name)', ({ url, base, want }) => {
    expect(isCloudTurnstileUrl(url, base)).toBe(want);
  });

  it.each([
    { name: 'valid hash', hash: '#turnstile_token=abc_123', want: 'abc_123' },
    { name: 'url-encoded token', hash: '#turnstile_token=abc%2B123%3D', want: 'abc+123=' },
    { name: 'empty token', hash: '#turnstile_token=', want: null },
    { name: 'unrelated hash', hash: '#foo=bar', want: null },
    { name: 'oversized token (>4096)', hash: `#turnstile_token=${'a'.repeat(4097)}`, want: null },
  ])('extractTurnstileTokenFromHash ($name)', ({ hash, want }) => {
    expect(extractTurnstileTokenFromHash(hash)).toBe(want);
  });

  it('rejects COMPLETE_CLOUD_TURNSTILE from arbitrary webpages and allows exact Turnstile page', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, INLAY_CLOUD_SETTINGS);

    const evilRes = await handleExtensionMessage(
      {
        type: 'COMPLETE_CLOUD_TURNSTILE',
        payload: { turnstileToken: 'tok_stolen' },
      },
      {
        db,
        storage,
        sender: classifyMessageSender(
          { url: 'https://evil.example/v1/auth/turnstile' },
          'chrome-extension://ext-id',
        ),
      },
    );
    expect(evilRes).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });

    const wrongPathRes = await handleExtensionMessage(
      {
        type: 'COMPLETE_CLOUD_TURNSTILE',
        payload: { turnstileToken: 'tok_wrong_path' },
      },
      {
        db,
        storage,
        sender: classifyMessageSender(
          { url: `${MANAGED_CLOUD_BASE_URL}/privacy.html` },
          'chrome-extension://ext-id',
        ),
      },
    );
    expect(wrongPathRes).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('OPEN_CLOUD_TURNSTILE opens /v1/auth/turnstile and degrades cleanly when tab creation fails', async () => {
    const createdUrls: string[] = [];
    const okRes = await handleExtensionMessage(
      { type: 'OPEN_CLOUD_TURNSTILE' },
      {
        sender: { kind: 'content_script', hostname: 'en.wikipedia.org' },
        cloudBaseUrlOverride: 'https://api.inlay.zhenzhu.app',
        createTab: async (url) => {
          createdUrls.push(url);
        },
      },
    );
    expect(okRes).toEqual({
      ok: true,
      type: 'OPEN_CLOUD_TURNSTILE',
      data: { opened: true },
    });
    expect(createdUrls).toEqual(['https://api.inlay.zhenzhu.app/v1/auth/turnstile']);

    const failRes = await handleExtensionMessage(
      { type: 'OPEN_CLOUD_TURNSTILE' },
      {
        sender: { kind: 'extension_page' },
        cloudBaseUrlOverride: 'https://api.inlay.zhenzhu.app',
        createTab: async () => {
          throw new Error('tabs blocked');
        },
      },
    );
    expect(failRes).toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
    });
  });

  it('COMPLETE_CLOUD_TURNSTILE stores anonymous session, clears cooldown, closes senderTabId, and preserves signed-in account sessions', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, INLAY_CLOUD_SETTINGS);
    await storage.set({
      [CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]: {
        exhaustedUntilMs: Date.parse('2026-12-07T00:00:00.000Z'),
      },
    });

    const removedTabs: number[] = [];
    let capturedToken = '';
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      const urlStr = String(url);
      if (urlStr === `${MANAGED_CLOUD_BASE_URL}/readyz`) {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }
      if (urlStr === `${MANAGED_CLOUD_BASE_URL}/v1/auth/anonymous`) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { turnstile_token?: string };
        capturedToken = body.turnstile_token ?? '';
        return new Response(
          JSON.stringify({
            access_token: 'jwt_anon_turnstile',
            expires_at: '2026-12-13T10:00:00.000Z',
            tier: 'free',
            daily_wsd_limit: 100,
          }),
          { status: 201 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const sender = classifyMessageSender(
      { url: `${MANAGED_CLOUD_BASE_URL}/v1/auth/turnstile` },
      'chrome-extension://ext-id',
    );
    const res = await handleExtensionMessage(
      {
        type: 'COMPLETE_CLOUD_TURNSTILE',
        payload: { turnstileToken: 'cf_turnstile_1click_ok' },
      },
      {
        db,
        storage,
        fetchFn,
        cloudBaseUrlOverride: MANAGED_CLOUD_BASE_URL,
        sender,
        senderTabId: 77,
        removeTab: async (tabId) => {
          removedTabs.push(tabId);
        },
      },
    );

    expect(res).toEqual({
      ok: true,
      type: 'COMPLETE_CLOUD_TURNSTILE',
      data: { verified: true, dailyWsdLimit: 100 },
    });
    expect(capturedToken).toBe('cf_turnstile_1click_ok');
    expect(removedTabs).toEqual([77]);
    const storedAfter = await storage.get([
      CLOUD_SESSION_STORAGE_KEY,
      CLOUD_QUOTA_COOLDOWN_STORAGE_KEY,
    ]);
    const saved = CloudSessionSchema.parse(storedAfter[CLOUD_SESSION_STORAGE_KEY]);
    expect(saved.accessToken).toBe('jwt_anon_turnstile');
    expect(saved.dailyWsdLimit).toBe(100);
    expect(storedAfter[CLOUD_QUOTA_COOLDOWN_STORAGE_KEY] ?? undefined).toBeUndefined();

    // Invariant: if user already has a signed-in account session (refreshToken), never overwrite it.
    const accountSession = {
      accessToken: 'jwt_pro_account',
      expiresAt: '2026-12-07T10:00:00.000Z',
      tier: 'paid' as const,
      dailyWsdLimit: 100,
      refreshToken: 'rt_keep_me',
      email: 'learner@example.com',
    };
    await storage.set({ [CLOUD_SESSION_STORAGE_KEY]: accountSession });

    const preserveRes = await handleExtensionMessage(
      {
        type: 'COMPLETE_CLOUD_TURNSTILE',
        payload: { turnstileToken: 'cf_turnstile_ignored' },
      },
      {
        db,
        storage,
        fetchFn,
        cloudBaseUrlOverride: MANAGED_CLOUD_BASE_URL,
        sender,
        senderTabId: 88,
        removeTab: async (tabId) => {
          removedTabs.push(tabId);
        },
      },
    );
    expect(preserveRes).toEqual({
      ok: true,
      type: 'COMPLETE_CLOUD_TURNSTILE',
      data: { verified: true, alreadySignedIn: true },
    });
    expect(removedTabs).toEqual([77, 88]);
    const preserved = await storage.get(CLOUD_SESSION_STORAGE_KEY);
    expect(preserved[CLOUD_SESSION_STORAGE_KEY]).toEqual(accountSession);
  });

  it('fault injection: leaves storage untouched and keeps tab open when Turnstile exchange fails (403 / 503)', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, INLAY_CLOUD_SETTINGS);

    const removedTabs: number[] = [];
    const sender = classifyMessageSender(
      { url: `${MANAGED_CLOUD_BASE_URL}/v1/auth/turnstile` },
      'chrome-extension://ext-id',
    );

    const bad403Fetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'forbidden',
            message: 'Turnstile check failed.',
            retryable: false,
          },
        }),
        { status: 403 },
      ),
    );

    const err403 = await handleExtensionMessage(
      {
        type: 'COMPLETE_CLOUD_TURNSTILE',
        payload: { turnstileToken: 'bad_tok' },
      },
      {
        db,
        storage,
        fetchFn: bad403Fetch,
        cloudBaseUrlOverride: MANAGED_CLOUD_BASE_URL,
        sender,
        senderTabId: 91,
        removeTab: async (tabId) => {
          removedTabs.push(tabId);
        },
      },
    );
    expect(err403).toMatchObject({
      ok: false,
      error: { code: 'forbidden', retryable: false },
    });
    const afterErr = await storage.get(CLOUD_SESSION_STORAGE_KEY);
    expect(afterErr[CLOUD_SESSION_STORAGE_KEY]).toBeUndefined();
    expect(removedTabs).toEqual([]);

    const down503Fetch: typeof fetch = vi.fn(async () => {
      throw new TypeError('network down');
    });
    const err503 = await handleExtensionMessage(
      {
        type: 'COMPLETE_CLOUD_TURNSTILE',
        payload: { turnstileToken: 'tok_offline' },
      },
      {
        db,
        storage,
        fetchFn: down503Fetch,
        sleepFn: async () => {},
        cloudBaseUrlOverride: MANAGED_CLOUD_BASE_URL,
        sender,
        senderTabId: 92,
        removeTab: async (tabId) => {
          removedTabs.push(tabId);
        },
      },
    );
    expect(err503).toMatchObject({
      ok: false,
      error: { code: 'unavailable', retryable: true },
    });
    expect(removedTabs).toEqual([]);
  });
});
