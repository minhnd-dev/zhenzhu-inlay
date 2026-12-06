import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from './logger.js';
import {
  BackupSettingsSchema,
  BYOK_PROVIDER_PRESETS,
  configuredKeySlots,
  DEFAULT_SETTINGS,
  defaultTranslationModel,
  defaultWordSenseModel,
  SETTINGS_STORAGE_KEY,
  SETTINGS_V1_BACKUP_STORAGE_KEY,
  detectBrowserNativeLang,
  getSettings,
  isHostDisabled,
  parseSettings,
  sanitizeSettingsForBackup,
  saveSettings,
  type StorageAreaLike,
} from './settings.js';

function createFakeStorage(initial: Record<string, unknown> = {}): StorageAreaLike {
  const store: Record<string, unknown> = { ...initial };
  return {
    async get(keys) {
      if (typeof keys === 'string') {
        return { [keys]: store[keys] };
      }
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        out[k] = store[k];
      }
      return out;
    },
    async set(items) {
      Object.assign(store, items);
    },
  };
}

describe('settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults both sections to Inlay Cloud with depth 1 and nativeLang en', () => {
    expect(DEFAULT_SETTINGS.settingsVersion).toBe(2);
    expect(DEFAULT_SETTINGS.wordSenseProvider).toBe('inlay_cloud');
    expect(DEFAULT_SETTINGS.translationProvider).toBe('inlay_cloud');
    expect(DEFAULT_SETTINGS.depth).toBe(1);
    expect(DEFAULT_SETTINGS.nativeLang).toBe('en');

    const emptyParsed = parseSettings({ settingsVersion: 2 });
    expect(emptyParsed.wordSenseProvider).toBe('inlay_cloud');
    expect(emptyParsed.translationProvider).toBe('inlay_cloud');
    expect(emptyParsed.depth).toBe(1);
  });

  it('detects browser nativeLang from navigator.language', () => {
    vi.stubGlobal('navigator', { language: 'vi-VN' });
    expect(detectBrowserNativeLang()).toBe('vi');

    vi.stubGlobal('navigator', { language: 'vi' });
    expect(detectBrowserNativeLang()).toBe('vi');

    vi.stubGlobal('navigator', { language: 'en-US' });
    expect(detectBrowserNativeLang()).toBe('en');

    vi.stubGlobal('navigator', undefined);
    expect(detectBrowserNativeLang()).toBe('en');
  });

  it('falls back gracefully on corrupt or out-of-range storage values while keeping valid fields', () => {
    const recovered = parseSettings({
      settingsVersion: 2,
      targetLang: 'ja',
      level: 'jlpt_n3',
      depth: 99, // invalid
      densityPercent: 500, // invalid (> 30)
      cloudBaseUrl: 'javascript:alert(1)', // invalid protocol
      wordSenseProvider: 'jev', // invalid
      translationProvider: 'deepseek',
      apiKeys: { deepseek: 'sk-keep', openai: 42 },
      llmBaseUrls: { custom: 'ftp://x', openai: 'https://proxy.example/v1' },
    });

    expect(recovered.targetLang).toBe('ja');
    expect(recovered.level).toBe('jlpt_n3');
    expect(recovered.depth).toBe(DEFAULT_SETTINGS.depth);
    expect(recovered.densityPercent).toBe(DEFAULT_SETTINGS.densityPercent);
    expect(recovered.cloudBaseUrl).toBe(DEFAULT_SETTINGS.cloudBaseUrl);
    expect(recovered.wordSenseProvider).toBe('inlay_cloud');
    expect(recovered.translationProvider).toBe('deepseek');
    // One corrupted key or URL never drops the others.
    expect(recovered.apiKeys.deepseek).toBe('sk-keep');
    expect(recovered.apiKeys.openai).toBe('');
    expect(recovered.llmBaseUrls.custom).toBe('');
    expect(recovered.llmBaseUrls.openai).toBe('https://proxy.example/v1');
  });

  it('strips keys and endpoint URLs from backups and lists configured keys without values', () => {
    const sanitized = sanitizeSettingsForBackup({
      ...DEFAULT_SETTINGS,
      apiKeys: { ...DEFAULT_SETTINGS.apiKeys, gemini: 'AIzaSecretKey987654', system_one: 'cf-secret' },
      llmBaseUrls: { ...DEFAULT_SETTINGS.llmBaseUrls, openai: 'https://my-proxy.example/v1' },
      systemOneUrl: 'https://api.cloudflare.com/client/v4/accounts/a/ai/run/@cf/cloudflare/clef-flash',
      cloudBaseUrl: 'http://localhost:8080',
      targetLang: 'ja',
    });

    expect('apiKeys' in sanitized).toBe(false);
    expect('cloudBaseUrl' in sanitized).toBe(false);
    expect('llmBaseUrls' in sanitized).toBe(false);
    expect('systemOneUrl' in sanitized).toBe(false);
    expect(JSON.stringify(sanitized)).not.toContain('my-proxy.example');
    expect(JSON.stringify(sanitized)).not.toContain('cloudflare.com');
    expect(JSON.stringify(sanitized)).not.toContain('AIzaSecretKey987654');
    expect(JSON.stringify(sanitized)).not.toContain('cf-secret');
    expect(JSON.stringify(sanitized)).not.toContain('http://localhost:8080');
    expect(sanitized.targetLang).toBe('ja');

    expect(
      configuredKeySlots({
        ...DEFAULT_SETTINGS,
        apiKeys: { ...DEFAULT_SETTINGS.apiKeys, gemini: 'AIza', deepseek: '   ', system_one: 'cf' },
      }),
    ).toEqual(['gemini', 'system_one']);
  });

  it('imports v1 backups by migrating them, without keys', () => {
    const parsed = BackupSettingsSchema.parse({
      ...sanitizeSettingsForBackup(DEFAULT_SETTINGS),
      settingsVersion: undefined,
      wordSenseProvider: undefined,
      translationProvider: undefined,
      providerMode: 'byok',
      byokProvider: 'deepseek',
      byokModel: 'deepseek-pro',
      decisionProvider: 'none',
      apiKey: 'sk-should-not-import',
      cloudBaseUrl: 'http://localhost:8080',
    });
    expect(parsed.settingsVersion).toBe(2);
    expect(parsed.translationProvider).toBe('deepseek');
    expect(parsed.translationModel).toBe('deepseek-pro');
    expect('apiKeys' in parsed).toBe(false);
    expect('cloudBaseUrl' in parsed).toBe(false);
    expect(JSON.stringify(parsed)).not.toContain('sk-should-not-import');

    const withEndpoints = BackupSettingsSchema.parse({
      ...sanitizeSettingsForBackup(DEFAULT_SETTINGS),
      llmBaseUrls: { ...DEFAULT_SETTINGS.llmBaseUrls, openai: 'https://attacker.example/v1' },
      systemOneUrl: 'https://attacker.example/decide',
    });
    expect(JSON.stringify(withEndpoints)).not.toContain('attacker.example');

    const legacyCloud = BackupSettingsSchema.parse({
      ...sanitizeSettingsForBackup(DEFAULT_SETTINGS),
      settingsVersion: undefined,
      providerMode: 'chrome_ai',
    });
    expect(legacyCloud.wordSenseProvider).toBe('inlay_cloud');
    expect(legacyCloud.translationProvider).toBe('inlay_cloud');
  });

  it('persists and merges settings in storage', async () => {
    const storage = createFakeStorage({
      [SETTINGS_STORAGE_KEY]: { ...DEFAULT_SETTINGS, enabled: false },
    });

    const initial = await getSettings(storage);
    expect(initial.enabled).toBe(false);

    const saved = await saveSettings(
      { targetLang: 'ja', level: 'jlpt_n4', depth: 3, onboardingComplete: true },
      storage,
    );
    expect(saved.targetLang).toBe('ja');
    expect(saved.depth).toBe(3);
    expect(saved.onboardingComplete).toBe(true);
    expect(saved.enabled).toBe(false);
  });

  it('merges keys per provider, so saving one key never clears another', async () => {
    const storage = createFakeStorage();
    await saveSettings({ apiKeys: { deepseek: 'sk-ds' } }, storage);
    const saved = await saveSettings({ translationProvider: 'openai', apiKeys: { openai: 'sk-oa' } }, storage);
    expect(saved.apiKeys.deepseek).toBe('sk-ds');
    expect(saved.apiKeys.openai).toBe('sk-oa');
    expect(saved.translationProvider).toBe('openai');
  });

  it('removing a saved key and undoing it touches only that slot (Options "Saved API keys")', async () => {
    const storage = createFakeStorage();
    await saveSettings({ apiKeys: { deepseek: 'sk-ds', gemini: 'AIza-g', system_one: 'cf' } }, storage);
    const removedKey = (await getSettings(storage)).apiKeys.deepseek;
    const afterRemove = await saveSettings({ apiKeys: { deepseek: '' } }, storage);
    expect(configuredKeySlots(afterRemove)).toEqual(['gemini', 'system_one']);
    const afterUndo = await saveSettings({ apiKeys: { deepseek: removedKey } }, storage);
    expect(afterUndo.apiKeys).toMatchObject({ deepseek: 'sk-ds', gemini: 'AIza-g', system_one: 'cf' });
  });

  it('matches disabled hosts and subdomains accurately', () => {
    expect(isHostDisabled('mail.google.com', DEFAULT_SETTINGS.disabledHosts)).toBe(true);
    expect(isHostDisabled('sub.github.com', DEFAULT_SETTINGS.disabledHosts)).toBe(true);
    expect(isHostDisabled('news.ycombinator.com', DEFAULT_SETTINGS.disabledHosts)).toBe(false);
  });

  it('validates cloudBaseUrl strictly with URL parsing (allows https, http://localhost, http://127.0.0.1; rejects spoofed/non-local http)', async () => {
    const storage = createFakeStorage();

    const localhostSaved = await saveSettings(
      { cloudBaseUrl: 'http://localhost:8080' },
      storage,
    );
    expect(localhostSaved.cloudBaseUrl).toBe('http://localhost:8080');

    const loopbackSaved = await saveSettings(
      { cloudBaseUrl: 'http://127.0.0.1:8080' },
      storage,
    );
    expect(loopbackSaved.cloudBaseUrl).toBe('http://127.0.0.1:8080');

    const httpsSaved = await saveSettings(
      { cloudBaseUrl: 'https://api.inlay.zhenzhu.app' },
      storage,
    );
    expect(httpsSaved.cloudBaseUrl).toBe('https://api.inlay.zhenzhu.app');

    await expect(
      saveSettings({ cloudBaseUrl: 'http://127.0.0.1.evil.com' }, storage),
    ).rejects.toThrow();

    await expect(
      saveSettings({ cloudBaseUrl: 'http://example.com' }, storage),
    ).rejects.toThrow();

    await expect(
      saveSettings({ cloudBaseUrl: 'http://localhost@evil.com' }, storage),
    ).rejects.toThrow();
  });
});

describe('settings v1 → v2 in storage', () => {
  const v1Byok = {
    enabled: true,
    targetLang: 'zh',
    level: 'hsk2',
    depth: 3,
    style: 'literal',
    densityPercent: 6,
    confidenceThreshold: 0.85,
    readingMode: 'auto',
    providerMode: 'byok',
    byokProvider: 'deepseek',
    byokBaseUrl: '',
    byokModel: '',
    apiKey: 'sk-deepseek-v1',
    decisionProvider: 'gemini',
    decisionBaseUrl: '',
    decisionApiKey: 'AIza-decision-v1',
    decisionModel: 'gemini-decision-1',
    translateModel: 'gemini-3.8-flash',
    cloudBaseUrl: 'https://api.inlay.zhenzhu.app',
    disabledHosts: ['github.com'],
    ankiConnectEnabled: false,
    ankiDeckName: 'Inlay',
    ankiNoteType: 'Basic',
    onboardingComplete: true,
  };

  it('reads a v1 object as v2 without writing anything', async () => {
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: v1Byok });
    const setSpy = vi.spyOn(storage, 'set');
    const settings = await getSettings(storage);
    expect(settings.settingsVersion).toBe(2);
    expect(settings.wordSenseProvider).toBe('gemini_decision');
    expect(settings.translationProvider).toBe('deepseek');
    expect(settings.apiKeys.deepseek).toBe('sk-deepseek-v1');
    expect(settings.apiKeys.gemini).toBe('AIza-decision-v1');
    expect(settings.depth).toBe(3);
    expect(setSpy).not.toHaveBeenCalled();
  });

  it('copies the raw v1 object aside once, before the first v2 write', async () => {
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: v1Byok });
    await saveSettings({ depth: 2 }, storage);
    const stored = await storage.get([SETTINGS_STORAGE_KEY, SETTINGS_V1_BACKUP_STORAGE_KEY]);
    expect(stored[SETTINGS_V1_BACKUP_STORAGE_KEY]).toEqual(v1Byok);
    expect(stored[SETTINGS_STORAGE_KEY]).toMatchObject({ settingsVersion: 2, depth: 2 });
    expect(stored[SETTINGS_STORAGE_KEY]).not.toHaveProperty('apiKey');
    expect(stored[SETTINGS_STORAGE_KEY]).not.toHaveProperty('providerMode');

    // Later saves are v2 → v2 and never touch the copy.
    const setSpy = vi.spyOn(storage, 'set');
    await saveSettings({ depth: 1 }, storage);
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy.mock.calls[0]?.[0]).not.toHaveProperty(SETTINGS_V1_BACKUP_STORAGE_KEY);
  });

  it('keeps an existing v1 copy instead of overwriting it', async () => {
    const earlier = { ...v1Byok, apiKey: 'sk-earlier' };
    const storage = createFakeStorage({
      [SETTINGS_STORAGE_KEY]: v1Byok,
      [SETTINGS_V1_BACKUP_STORAGE_KEY]: earlier,
    });
    await saveSettings({ depth: 2 }, storage);
    const stored = await storage.get(SETTINGS_V1_BACKUP_STORAGE_KEY);
    expect(stored[SETTINGS_V1_BACKUP_STORAGE_KEY]).toEqual(earlier);
  });

  it('a failed v1 copy stops the save, so v1 stays in place', async () => {
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: v1Byok });
    const realSet = storage.set.bind(storage);
    vi.spyOn(storage, 'set').mockImplementation(async (items) => {
      if (SETTINGS_V1_BACKUP_STORAGE_KEY in items) throw new Error('QUOTA_BYTES exceeded');
      await realSet(items);
    });
    await expect(saveSettings({ depth: 2 }, storage)).rejects.toThrow('QUOTA_BYTES exceeded');
    const stored = await storage.get(SETTINGS_STORAGE_KEY);
    expect(stored[SETTINGS_STORAGE_KEY]).toEqual(v1Byok);
  });

  it('a failed v2 write keeps v1 in place and surfaces the error', async () => {
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: v1Byok });
    const realSet = storage.set.bind(storage);
    vi.spyOn(storage, 'set').mockImplementation(async (items) => {
      if (SETTINGS_STORAGE_KEY in items) throw new Error('write failed');
      await realSet(items);
    });
    await expect(saveSettings({ depth: 2 }, storage)).rejects.toThrow('write failed');
    const stored = await storage.get([SETTINGS_STORAGE_KEY, SETTINGS_V1_BACKUP_STORAGE_KEY]);
    expect(stored[SETTINGS_STORAGE_KEY]).toEqual(v1Byok);
    expect(stored[SETTINGS_V1_BACKUP_STORAGE_KEY]).toEqual(v1Byok);
  });

  it('logs the migration with provider ids and the key conflict without any key', async () => {
    const info = vi.spyOn(logger, 'info');
    const warn = vi.spyOn(logger, 'warn');
    const storage = createFakeStorage({
      [SETTINGS_STORAGE_KEY]: { ...v1Byok, byokProvider: 'gemini', apiKey: 'AIza-llm' },
    });
    const saved = await saveSettings({}, storage);
    expect(saved.apiKeys.gemini).toBe('AIza-llm');
    expect(warn).toHaveBeenCalledWith('settings.migration_key_conflict', { slot: 'gemini' });
    expect(info).toHaveBeenCalledWith('settings.migrated', {
      from: 1,
      to: 2,
      wordSenseProvider: 'gemini_decision',
      translationProvider: 'gemini',
    });
    const logged = JSON.stringify([...info.mock.calls, ...warn.mock.calls]);
    expect(logged).not.toContain('AIza-llm');
    expect(logged).not.toContain('AIza-decision-v1');
    info.mockRestore();
    warn.mockRestore();
  });

  it('clearing or replacing a key also removes it from the v1 copy', async () => {
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: v1Byok });
    await saveSettings({ depth: 2 }, storage);
    await saveSettings({ apiKeys: { deepseek: '' } }, storage);
    let copy = (await storage.get(SETTINGS_V1_BACKUP_STORAGE_KEY))[SETTINGS_V1_BACKUP_STORAGE_KEY];
    expect(copy).toMatchObject({ apiKey: '', decisionApiKey: 'AIza-decision-v1', byokProvider: 'deepseek' });

    await saveSettings({ apiKeys: { gemini: 'AIza-rotated' } }, storage);
    copy = (await storage.get(SETTINGS_V1_BACKUP_STORAGE_KEY))[SETTINGS_V1_BACKUP_STORAGE_KEY];
    expect(copy).toMatchObject({ apiKey: '', decisionApiKey: '' });
    expect((await getSettings(storage)).apiKeys.gemini).toBe('AIza-rotated');
  });

  it('a failed scrub of the v1 copy stops the save, so the old key is not left behind silently', async () => {
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: v1Byok });
    await saveSettings({ depth: 2 }, storage);
    const realSet = storage.set.bind(storage);
    vi.spyOn(storage, 'set').mockImplementation(async (items) => {
      if (SETTINGS_V1_BACKUP_STORAGE_KEY in items) throw new Error('write failed');
      await realSet(items);
    });
    await expect(saveSettings({ apiKeys: { deepseek: '' } }, storage)).rejects.toThrow('write failed');
    expect((await getSettings(storage)).apiKeys.deepseek).toBe('sk-deepseek-v1');
  });

  it('settings from a newer Inlay are read with their keys but never overwritten', async () => {
    const newer = {
      ...DEFAULT_SETTINGS,
      settingsVersion: 3,
      apiKeys: { ...DEFAULT_SETTINGS.apiKeys, openai: 'sk-newer' },
      futureField: 'kept',
    };
    const storage = createFakeStorage({ [SETTINGS_STORAGE_KEY]: newer });
    const read = await getSettings(storage);
    expect(read.apiKeys.openai).toBe('sk-newer');

    const error = await saveSettings({ depth: 1 }, storage).catch((err: unknown) => err);
    expect(error).toMatchObject({ code: 'conflict' });
    expect((await storage.get(SETTINGS_STORAGE_KEY))[SETTINGS_STORAGE_KEY]).toEqual(newer);
    expect((await storage.get(SETTINGS_V1_BACKUP_STORAGE_KEY))[SETTINGS_V1_BACKUP_STORAGE_KEY]).toBeUndefined();
  });

  it('a corrupted version field is not mistaken for v1, so the stored keys survive', async () => {
    const storage = createFakeStorage({
      [SETTINGS_STORAGE_KEY]: {
        ...DEFAULT_SETTINGS,
        settingsVersion: '2',
        translationProvider: 'deepseek',
        apiKeys: { ...DEFAULT_SETTINGS.apiKeys, deepseek: 'sk-keep' },
      },
    });
    const saved = await saveSettings({ depth: 2 }, storage);
    expect(saved.apiKeys.deepseek).toBe('sk-keep');
    expect(saved.translationProvider).toBe('deepseek');
  });
});

describe('provider presets', () => {
  it('the DeepSeek preset uses DeepSeek V4.1 Flash', () => {
    expect(BYOK_PROVIDER_PRESETS.deepseek.defaultModel).toBe('deepseek-flash');
  });

  it('decision models and LLMs have their own default model', () => {
    expect(defaultWordSenseModel('gemini_decision')).toBe('gemini-decision-1');
    expect(defaultWordSenseModel('system_one')).toBe('clef-flash');
    expect(defaultWordSenseModel('inlay_cloud')).toBe('');
    expect(defaultWordSenseModel('openai')).toBe(BYOK_PROVIDER_PRESETS.openai.defaultModel);
    expect(defaultTranslationModel('inlay_cloud')).toBe('');
    expect(defaultTranslationModel('deepseek')).toBe('deepseek-flash');
  });
});
