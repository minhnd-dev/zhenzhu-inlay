import { describe, expect, it } from 'vitest';
import { isNewerSettings, isV1Settings, migrateSettingsV1, V1_PROVIDER_FIELDS } from './settings-migration.js';
import { parseSettings } from './settings.js';

describe('migrateSettingsV1', () => {
  const cases: {
    name: string;
    v1: Record<string, unknown>;
    expected: Record<string, unknown>;
    keys?: Record<string, string>;
    keyConflict?: boolean;
  }[] = [
    {
      name: 'Inlay Cloud user: both sections on Inlay Cloud, stored key kept',
      v1: { providerMode: 'managed_free', byokProvider: 'openai', apiKey: 'sk-oa', byokModel: 'gpt-x' },
      expected: {
        wordSenseProvider: 'inlay_cloud',
        wordSenseModel: '',
        translationProvider: 'inlay_cloud',
        translationModel: '',
      },
      keys: { openai: 'sk-oa' },
    },
    {
      name: 'legacy chrome_ai mode counts as Inlay Cloud',
      v1: { providerMode: 'chrome_ai', apiKey: 'AIza' },
      expected: { wordSenseProvider: 'inlay_cloud', translationProvider: 'inlay_cloud' },
      keys: { gemini: 'AIza' },
    },
    {
      name: 'Gemini LLM with Gemini Decisions reusing the LLM key',
      v1: { providerMode: 'byok', byokProvider: 'gemini', apiKey: 'AIza', decisionProvider: 'gemini' },
      expected: {
        wordSenseProvider: 'gemini_decision',
        wordSenseModel: '',
        translationProvider: 'gemini',
        translationModel: '',
      },
      keys: { gemini: 'AIza' },
    },
    {
      name: 'DeepSeek LLM with a separate Gemini Decisions key and a custom decision model',
      v1: {
        providerMode: 'byok',
        byokProvider: 'deepseek',
        apiKey: 'sk-ds',
        byokModel: 'deepseek-pro',
        decisionProvider: 'gemini',
        decisionApiKey: 'AIza-dec',
        decisionModel: 'gemini-decision-2',
      },
      expected: {
        wordSenseProvider: 'gemini_decision',
        wordSenseModel: 'gemini-decision-2',
        translationProvider: 'deepseek',
        translationModel: 'deepseek-pro',
      },
      keys: { deepseek: 'sk-ds', gemini: 'AIza-dec' },
    },
    {
      name: 'Gemini Decisions without any Gemini key: the LLM decides word senses',
      v1: { providerMode: 'byok', byokProvider: 'openai', apiKey: 'sk-oa', decisionProvider: 'gemini' },
      expected: { wordSenseProvider: 'openai', translationProvider: 'openai' },
      keys: { openai: 'sk-oa' },
    },
    {
      name: 'System One with URL and key',
      v1: {
        providerMode: 'byok',
        byokProvider: 'deepseek',
        apiKey: 'sk-ds',
        decisionProvider: 'system_one',
        decisionBaseUrl: 'https://api.cloudflare.com/client/v4/accounts/a/ai/run/@cf/cloudflare/clef-flash',
        decisionApiKey: 'cf-key',
        decisionModel: 'clef-flash',
      },
      expected: {
        wordSenseProvider: 'system_one',
        wordSenseModel: '',
        translationProvider: 'deepseek',
        systemOneUrl: 'https://api.cloudflare.com/client/v4/accounts/a/ai/run/@cf/cloudflare/clef-flash',
      },
      keys: { deepseek: 'sk-ds', system_one: 'cf-key' },
    },
    {
      name: 'System One missing its URL: the LLM decides word senses, the key is still kept',
      v1: {
        providerMode: 'byok',
        byokProvider: 'anthropic',
        apiKey: 'sk-ant',
        byokModel: 'claude-x',
        decisionProvider: 'system_one',
        decisionApiKey: 'cf-key',
      },
      expected: {
        wordSenseProvider: 'anthropic',
        wordSenseModel: 'claude-x',
        translationProvider: 'anthropic',
        translationModel: 'claude-x',
      },
      keys: { anthropic: 'sk-ant', system_one: 'cf-key' },
    },
    {
      name: 'decisions off: the LLM does both, custom base URL moves to its provider',
      v1: {
        providerMode: 'byok',
        byokProvider: 'custom',
        byokBaseUrl: 'http://localhost:11434/v1',
        byokModel: 'qwen3',
        decisionProvider: 'none',
      },
      expected: {
        wordSenseProvider: 'custom',
        translationProvider: 'custom',
        translationModel: 'qwen3',
        llmBaseUrls: expect.objectContaining({ custom: 'http://localhost:11434/v1' }),
      },
    },
    {
      name: 'a non-default Gemini translate model carries over; the old default becomes the default',
      v1: { providerMode: 'byok', byokProvider: 'gemini', apiKey: 'AIza', decisionProvider: 'none', translateModel: 'gemini-3.9-pro' },
      expected: { translationModel: 'gemini-3.9-pro', wordSenseModel: 'gemini-3.9-pro' },
    },
    {
      name: 'a model and base URL the v1 form filled in from the preset follow the current defaults',
      v1: {
        providerMode: 'byok',
        byokProvider: 'deepseek',
        apiKey: 'sk-ds',
        byokModel: 'deepseek-chat',
        byokBaseUrl: 'https://api.deepseek.com/v1',
        decisionProvider: 'none',
      },
      expected: {
        wordSenseProvider: 'deepseek',
        wordSenseModel: '',
        translationModel: '',
        llmBaseUrls: expect.objectContaining({ deepseek: '' }),
      },
      keys: { deepseek: 'sk-ds' },
    },
    {
      name: 'a base URL the user changed is kept',
      v1: { providerMode: 'byok', byokProvider: 'openai', apiKey: 'sk-oa', byokBaseUrl: 'https://proxy.example/v1' },
      expected: { llmBaseUrls: expect.objectContaining({ openai: 'https://proxy.example/v1' }) },
    },
    {
      name: 'two different Gemini keys: the LLM key wins and the conflict is reported',
      v1: { providerMode: 'byok', byokProvider: 'gemini', apiKey: 'AIza-llm', decisionProvider: 'gemini', decisionApiKey: 'AIza-dec' },
      expected: { wordSenseProvider: 'gemini_decision', translationProvider: 'gemini' },
      keys: { gemini: 'AIza-llm' },
      keyConflict: true,
    },
    {
      name: 'corrupt provider fields fall back to Gemini without losing the key',
      v1: { providerMode: 'byok', byokProvider: 'jev', apiKey: 42, decisionProvider: 'x', decisionApiKey: ' AIza ' },
      expected: { wordSenseProvider: 'gemini_decision', translationProvider: 'gemini' },
      keys: { gemini: 'AIza' },
    },
  ];

  it.each(cases)('$name', ({ v1, expected, keys = {}, keyConflict = false }) => {
    const migration = migrateSettingsV1(v1);
    expect(migration.keyConflict).toBe(keyConflict);
    expect(migration.settings).toMatchObject({ settingsVersion: 2, ...expected });
    for (const [slot, key] of Object.entries(keys)) {
      expect(migration.settings.apiKeys).toMatchObject({ [slot]: key });
    }
    for (const field of V1_PROVIDER_FIELDS) {
      expect(migration.settings).not.toHaveProperty(field);
    }
  });

  it('leaves fields outside the provider settings untouched', () => {
    const { settings } = migrateSettingsV1({ providerMode: 'managed_free', depth: 3, targetLang: 'ja' });
    expect(settings).toMatchObject({ depth: 3, targetLang: 'ja' });
  });

  it('only objects without a version are v1; newer versions are told apart', () => {
    expect(isV1Settings({})).toBe(true);
    expect(isV1Settings({ providerMode: 'byok' })).toBe(true);
    expect(isV1Settings({ settingsVersion: 2 })).toBe(false);
    expect(isV1Settings({ settingsVersion: 3 })).toBe(false);
    expect(isV1Settings({ settingsVersion: '2' })).toBe(false);
    expect(isNewerSettings({ settingsVersion: 3 })).toBe(true);
    expect(isNewerSettings({ settingsVersion: 2 })).toBe(false);
    expect(isNewerSettings({ settingsVersion: '3' })).toBe(false);
    expect(isNewerSettings({})).toBe(false);
    expect(isV1Settings(null)).toBe(false);
    expect(isV1Settings([])).toBe(false);
    expect(isV1Settings('v1')).toBe(false);
  });

  it('every migrated v1 object parses as valid v2 settings', () => {
    for (const { v1 } of cases) {
      const parsed = parseSettings(v1);
      expect(parsed.settingsVersion).toBe(2);
    }
  });
});
