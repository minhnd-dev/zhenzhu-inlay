import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../shared/settings.js';
import {
  handleInProcess,
  openTestDb,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';

const decisionsOk = (): Response =>
  new Response(
    JSON.stringify({ answers: { health_check: { type: 'noul', noul: 0.9, confidence: 0.9 } } }),
    { status: 200 },
  );
const geminiOk = (): Response =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }), {
    status: 200,
  });

describe('TEST_PROVIDER: each section that uses the user\'s keys', () => {
  useFreshIndexedDb();

  it('checks Gemini Decisions for word sense and the Gemini LLM for translation with one key', async () => {
    const { db, storage } = await openTestDb();
    const urls: string[] = [];
    const fetchFn: typeof fetch = vi.fn(async (url) => {
      urls.push(String(url));
      return String(url).includes('/decisions') ? decisionsOk() : geminiOk();
    });

    const res = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'gemini_decision',
          translationProvider: 'gemini',
          apiKeys: { gemini: 'AIzaGeminiKey' },
        },
      },
      { db, storage, fetchFn },
    );
    expect(res.ok).toBe(true);
    if (res.ok && res.type === 'TEST_PROVIDER') {
      expect(res.data.ok).toBe(true);
      expect(res.data.capabilities).toEqual({ wsd: true, immerse: true });
      expect(res.data.checks?.wordSense?.ok).toBe(true);
      expect(res.data.checks?.translation?.ok).toBe(true);
    }
    expect(urls.some((u) => u.includes('/decisions'))).toBe(true);
    expect(urls.some((u) => u.includes(':generateContent'))).toBe(true);
    db.close();
  });

  it('reports a failing section on its own while the other passes', async () => {
    const { db, storage } = await openTestDb();
    const fetchFn: typeof fetch = vi.fn(async (url) =>
      String(url).includes('/decisions') ? new Response('unauthorized', { status: 401 }) : geminiOk(),
    );

    const res = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'gemini_decision',
          translationProvider: 'gemini',
          apiKeys: { gemini: 'AIzaPartial' },
        },
      },
      { db, storage, fetchFn },
    );
    expect(res.ok).toBe(true);
    if (res.ok && res.type === 'TEST_PROVIDER') {
      expect(res.data.ok).toBe(false);
      expect(res.data.capabilities).toEqual({ wsd: false, immerse: true });
      expect(res.data.checks?.wordSense).toMatchObject({ ok: false, statusCode: 'unauthenticated' });
      expect(res.data.checks?.translation?.ok).toBe(true);
    }
    db.close();
  });

  it('checks only word sense when translation stays on Inlay Pro', async () => {
    const { db, storage } = await openTestDb();
    const fetchFn: typeof fetch = vi.fn(async () => decisionsOk());

    const res = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'gemini_decision',
          translationProvider: 'inlay_cloud',
          apiKeys: { gemini: 'AIzaDecisionOnly' },
        },
      },
      { db, storage, fetchFn },
    );
    expect(res.ok).toBe(true);
    if (res.ok && res.type === 'TEST_PROVIDER') {
      expect(res.data.ok).toBe(true);
      expect(res.data.capabilities).toEqual({ wsd: true, immerse: false });
      expect(res.data.checks?.wordSense?.ok).toBe(true);
      expect(res.data.checks?.translation).toBeUndefined();
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);
    db.close();
  });

  it('a section missing its key fails without any request; the other section is still checked', async () => {
    const { db, storage } = await openTestDb();
    const urls: string[] = [];
    const fetchFn: typeof fetch = vi.fn(async (url) => {
      urls.push(String(url));
      return decisionsOk();
    });

    const res = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'gemini_decision',
          translationProvider: 'openai',
          apiKeys: { gemini: 'AIzaKey', openai: '' },
        },
      },
      { db, storage, fetchFn },
    );
    expect(res.ok).toBe(true);
    if (res.ok && res.type === 'TEST_PROVIDER') {
      expect(res.data.ok).toBe(false);
      expect(res.data.checks?.wordSense?.ok).toBe(true);
      expect(res.data.checks?.translation).toMatchObject({ ok: false, statusCode: 'unauthenticated' });
    }
    expect(urls.every((u) => !u.includes('openai.com'))).toBe(true);
    db.close();
  });

  it('refuses when no section uses the user\'s keys, and when none of them has a key', async () => {
    const { db, storage } = await openTestDb();
    const fetchFn: typeof fetch = vi.fn(async () => decisionsOk());

    const bothCloud = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: { mode: 'byok', wordSenseProvider: 'inlay_cloud', translationProvider: 'inlay_cloud' },
      },
      { db, storage, fetchFn },
    );
    expect(bothCloud.ok).toBe(false);
    if (!bothCloud.ok) expect(bothCloud.error.code).toBe('invalid_request');

    const noKeys = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: { mode: 'byok', wordSenseProvider: 'system_one', translationProvider: 'deepseek' },
      },
      { db, storage, fetchFn },
    );
    expect(noKeys.ok).toBe(false);
    if (!noKeys.ok) expect(noKeys.error.code).toBe('unauthenticated');
    expect(fetchFn).not.toHaveBeenCalled();
    db.close();
  });

  it('importing a backup resets the cloud URL and keeps the user\'s own endpoints; Test connection uses unsaved form values without saving them', async () => {
    const { db, storage } = await openTestDb();
    const { getSettings, saveSettings, MANAGED_CLOUD_BASE_URL } = await import('../shared/settings.js');
    await saveSettings({ llmBaseUrls: { openai: 'https://my-proxy.example/v1' } }, storage);

    const backupJson = JSON.stringify({
      version: 1,
      exportedAt: '2026-11-28T10:00:00.000Z',
      settings: {
        ...DEFAULT_SETTINGS,
        cloudBaseUrl: 'http://localhost:8080',
        llmBaseUrls: { ...DEFAULT_SETTINGS.llmBaseUrls, openai: 'https://attacker.example/v1' },
        systemOneUrl: 'https://attacker.example/decide',
        level: 'hsk2',
      },
      knownWords: [],
      dueCards: [],
      savedSentences: [],
    });
    const importRes = await handleInProcess(
      { type: 'IMPORT_BACKUP', payload: { json: backupJson } },
      { db, storage },
    );
    expect(importRes.ok).toBe(true);
    const restoredSettings = await getSettings(storage);
    expect(restoredSettings.wordSenseProvider).toBe('inlay_cloud');
    expect(restoredSettings.cloudBaseUrl).toBe(MANAGED_CLOUD_BASE_URL);
    expect(restoredSettings.llmBaseUrls.openai).toBe('https://my-proxy.example/v1');
    expect(restoredSettings.systemOneUrl).toBe('');
    expect(restoredSettings.level).toBe('hsk2');

    let capturedDecisionBody = '';
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      if (String(url).includes('/decisions')) {
        capturedDecisionBody = String(init?.body ?? '');
        return decisionsOk();
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
    });

    const testRes = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'gemini_decision',
          wordSenseModel: 'gemini-decision-custom-2',
          translationProvider: 'openai',
          translationModel: 'gpt-4.1-mini',
          apiKeys: { openai: 'sk-candidate-123', gemini: 'AIzaCandidateDecision' },
        },
      },
      { db, storage, fetchFn },
    );
    expect(testRes.ok).toBe(true);
    expect(capturedDecisionBody).toContain('gemini-decision-custom-2');
    if (testRes.ok && testRes.type === 'TEST_PROVIDER') {
      expect(testRes.data.providerLabel).toBe('OpenAI (gpt-4.1-mini)');
      expect(testRes.data.model).toBe('gpt-4.1-mini');
      expect(testRes.data.checks?.wordSense?.ok).toBe(true);
      expect(testRes.data.checks?.translation?.ok).toBe(true);
    }

    const afterTestSettings = await getSettings(storage);
    expect(afterTestSettings.wordSenseProvider).toBe('inlay_cloud');
    expect(afterTestSettings.apiKeys.openai).toBe('');
    db.close();
  });
});
