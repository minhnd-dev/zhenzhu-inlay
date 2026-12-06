import { z } from 'zod';
import { InlayError, InlayInvariantError } from './errors.js';
import { detectBrowserUiLanguage } from './languages.js';
import { logger } from './logger.js';
import {
  emptyApiKeys,
  emptyLlmBaseUrls,
  isNewerSettings,
  isV1Settings,
  migrateSettingsV1,
} from './settings-migration.js';
import {
  ImmersionDepthSchema,
  KEY_SLOTS,
  LLM_PROVIDERS,
  NativeLangSchema,
  PinyinModeSchema,
  ProficiencyLevelSchema,
  TargetLangSchema,
  TranslationProviderSchema,
  TranslationStyleSchema,
  WordSenseProviderSchema,
  type ByokProvider,
  type KeySlot,
  type LlmProvider,
  type NativeLang,
  type Settings,
  type TranslationProvider,
  type WordSenseProvider,
} from './types.js';

export interface ByokProviderPreset {
  label: string;
  defaultModel: string;
  defaultBaseUrl: string;
  keyPlaceholder: string;
  docsHint: string;
}

export const BYOK_PROVIDER_PRESETS: Record<ByokProvider, ByokProviderPreset> = {
  gemini: {
    label: 'Google Gemini',
    defaultModel: 'gemini-3.8-flash',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyPlaceholder: 'AIza...',
    docsHint:
      'Uses gemini-decision-1 for WSD/triage + Flash for phrases & i+1 sentences (free tier on AI Studio).',
  },
  openrouter: {
    label: 'OpenRouter',
    defaultModel: 'google/gemini-2.5-flash',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    docsHint: 'One key for Gemini, Claude, GPT, DeepSeek, and Qwen models.',
  },
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-4.1-mini',
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-...',
    docsHint: 'Fast GPT-4.1-mini / GPT-4o-mini structured JSON.',
  },
  anthropic: {
    label: 'Anthropic Claude',
    defaultModel: 'claude-haiku-4-5',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    keyPlaceholder: 'sk-ant-...',
    docsHint: 'Direct browser BYOK via Anthropic Messages API.',
  },
  deepseek: {
    label: 'DeepSeek',
    defaultModel: 'deepseek-flash',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    keyPlaceholder: 'sk-...',
    docsHint: 'DeepSeek V4.1 Flash: very low cost and strong Chinese/Vietnamese fluency.',
  },
  custom: {
    label: 'Custom OpenAI-Compatible',
    defaultModel: 'qwen2.5:7b',
    defaultBaseUrl: 'http://localhost:11434/v1',
    keyPlaceholder: 'Optional for local Ollama/LM Studio',
    docsHint:
      'Works with Ollama, LM Studio, Groq, Together, vLLM, or any /v1/chat/completions endpoint.',
  },
};

/** The model each decision-model provider uses when the model field is left empty. */
export const DEFAULT_DECISION_MODELS = {
  gemini_decision: 'gemini-decision-1',
  system_one: 'clef-flash',
} as const;

/** The model a word-sense provider uses when its model field is empty ('' for Inlay Cloud). */
export function defaultWordSenseModel(provider: WordSenseProvider): string {
  switch (provider) {
    case 'inlay_cloud':
      return '';
    case 'gemini_decision':
    case 'system_one':
      return DEFAULT_DECISION_MODELS[provider];
    default:
      return BYOK_PROVIDER_PRESETS[provider].defaultModel;
  }
}

/** The model a translation provider uses when its model field is empty ('' for Inlay Pro). */
export function defaultTranslationModel(provider: TranslationProvider): string {
  return provider === 'inlay_cloud' ? '' : BYOK_PROVIDER_PRESETS[provider].defaultModel;
}

/** Which stored key a word-sense provider uses; null for Inlay Cloud. */
export function wordSenseKeySlot(provider: WordSenseProvider): KeySlot | null {
  if (provider === 'inlay_cloud') return null;
  return provider === 'gemini_decision' ? 'gemini' : provider;
}

/** Either section relies on Inlay Cloud (and so on its session, quota and Turnstile). */
export function usesInlayCloud(settings: Pick<Settings, 'wordSenseProvider' | 'translationProvider'>): boolean {
  return settings.wordSenseProvider === 'inlay_cloud' || settings.translationProvider === 'inlay_cloud';
}

/**
 * Sentence and Paragraph translation run on Inlay Cloud, so they need Pro or the trial. An own
 * translation key opens every depth.
 */
export function deepModesNeedPro(settings: Pick<Settings, 'translationProvider'>): boolean {
  return settings.translationProvider === 'inlay_cloud';
}

export const SETTINGS_STORAGE_KEY = 'inlay_settings';
export const CLOUD_SESSION_STORAGE_KEY = 'inlay_cloud_session';
/** The raw v1 object, copied once before the first v2 write so nothing is lost by the migration. */
export const SETTINGS_V1_BACKUP_STORAGE_KEY = 'inlay_settings_v1_backup';

export const MANAGED_CLOUD_BASE_URL =
  typeof __INLAY_CLOUD_URL__ === 'string' && __INLAY_CLOUD_URL__.length > 0
    ? __INLAY_CLOUD_URL__
    : 'https://api.inlay.zhenzhu.app';

export const DEFAULT_DISABLED_HOSTS: readonly string[] = [
  'mail.google.com',
  'outlook.live.com',
  'docs.google.com',
  'accounts.google.com',
  'github.com',
  'chase.com',
  'bankofamerica.com',
  'wellsfargo.com',
  'citibank.com',
  'hsbc.com',
  'paypal.com',
  'stripe.com',
  'wise.com',
];

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  nativeLang: 'en',
  targetLang: 'zh',
  level: 'none',
  depth: 1,
  style: 'literal',
  densityPercent: 6,
  confidenceThreshold: 0.85,
  readingMode: 'auto',
  settingsVersion: 2,
  wordSenseProvider: 'inlay_cloud',
  wordSenseModel: '',
  translationProvider: 'inlay_cloud',
  translationModel: '',
  apiKeys: emptyApiKeys(),
  llmBaseUrls: emptyLlmBaseUrls(),
  systemOneUrl: '',
  cloudBaseUrl: MANAGED_CLOUD_BASE_URL,
  disabledHosts: [...DEFAULT_DISABLED_HOSTS],
  ankiConnectEnabled: false,
  ankiDeckName: 'Inlay',
  ankiNoteType: 'Basic',
  onboardingComplete: false,
};

/**
 * Detects the user's preferred gloss/UI language (`en | vi | zh | ja | ko | es`) from browser locale,
 * falling back to `'en'` when unsupported.
 */
export function detectBrowserNativeLang(): NativeLang {
  return detectBrowserUiLanguage();
}

function isHttpUrl(u: string): boolean {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function optionalHttpUrl(field: string) {
  return z
    .string()
    .trim()
    .max(512)
    .refine((u) => u === '' || isHttpUrl(u), {
      message: `${field} must be empty or a valid http(s) URL`,
    });
}

const ApiKeySchema = z.string().max(512).default('');
const ModelSchema = z.string().trim().max(128).default('');

const ApiKeysSchema = z.object({
  gemini: ApiKeySchema,
  openrouter: ApiKeySchema,
  openai: ApiKeySchema,
  anthropic: ApiKeySchema,
  deepseek: ApiKeySchema,
  custom: ApiKeySchema,
  system_one: ApiKeySchema,
});

const LlmBaseUrlsSchema = z.object({
  gemini: optionalHttpUrl('llmBaseUrls.gemini').default(''),
  openrouter: optionalHttpUrl('llmBaseUrls.openrouter').default(''),
  openai: optionalHttpUrl('llmBaseUrls.openai').default(''),
  anthropic: optionalHttpUrl('llmBaseUrls.anthropic').default(''),
  deepseek: optionalHttpUrl('llmBaseUrls.deepseek').default(''),
  custom: optionalHttpUrl('llmBaseUrls.custom').default(''),
});

export const SettingsSchema = z.object({
  enabled: z.boolean(),
  nativeLang: NativeLangSchema.default('en'),
  targetLang: TargetLangSchema,
  level: ProficiencyLevelSchema,
  depth: ImmersionDepthSchema,
  style: TranslationStyleSchema,
  densityPercent: z.number().finite().min(1).max(30),
  confidenceThreshold: z.number().finite().min(0.5).max(0.99),
  readingMode: PinyinModeSchema,
  settingsVersion: z.literal(2),
  wordSenseProvider: WordSenseProviderSchema.default('inlay_cloud'),
  wordSenseModel: ModelSchema,
  translationProvider: TranslationProviderSchema.default('inlay_cloud'),
  translationModel: ModelSchema,
  apiKeys: ApiKeysSchema.default(emptyApiKeys),
  llmBaseUrls: LlmBaseUrlsSchema.default(emptyLlmBaseUrls),
  systemOneUrl: optionalHttpUrl('systemOneUrl').default(''),
  cloudBaseUrl: z
    .string()
    .trim()
    .max(512)
    .url()
    .refine(
      (u) => {
        try {
          const parsed = new URL(u);
          if (parsed.protocol === 'https:') {
            return true;
          }
          return (
            parsed.protocol === 'http:' &&
            (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
          );
        } catch {
          return false;
        }
      },
      {
        message: 'cloudBaseUrl must use https://, http://127.0.0.1, or http://localhost',
      },
    )
    .default(MANAGED_CLOUD_BASE_URL),
  disabledHosts: z.array(z.string().trim().min(1).max(255)).max(500),
  ankiConnectEnabled: z.boolean(),
  ankiDeckName: z.string().trim().min(1).max(128),
  ankiNoteType: z.string().trim().min(1).max(128),
  onboardingComplete: z.boolean(),
});

/**
 * Settings in a backup file: no keys and no endpoint URLs (cloud, LLM base URLs, System One), so a
 * backup from someone else can never send this user's keys to a server the file names. Import keeps
 * the current endpoints. Backups written before settings v2 carry v1 provider fields; they are
 * migrated (without their keys) on import.
 */
export const BackupSettingsSchema = z.preprocess(
  (raw) => {
    if (!isV1Settings(raw)) return raw;
    const record = raw.providerMode === 'chrome_ai' ? { ...raw, providerMode: 'managed_free' } : raw;
    const { apiKeys: _keys, ...migrated } = migrateSettingsV1(record).settings;
    return migrated;
  },
  SettingsSchema.omit({ apiKeys: true, cloudBaseUrl: true, llmBaseUrls: true, systemOneUrl: true }),
);

export type BackupSettings = z.infer<typeof BackupSettingsSchema>;

export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove?(keys: string | string[]): Promise<void>;
}

function getDefaultStorageArea(): StorageAreaLike {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  throw new Error('chrome.storage.local is unavailable in this environment');
}

function cloneSettings(settings: Settings): Settings {
  return {
    ...settings,
    apiKeys: { ...settings.apiKeys },
    llmBaseUrls: { ...settings.llmBaseUrls },
    disabledHosts: [...settings.disabledHosts],
  };
}

/** Recovers each key on its own, so one corrupted key never drops the others. */
function pickApiKeys(raw: unknown): Record<KeySlot, string> {
  const out = emptyApiKeys();
  if (!raw || typeof raw !== 'object') return out;
  const record = raw as Record<string, unknown>;
  for (const slot of KEY_SLOTS) {
    const parsed = ApiKeysSchema.shape[slot].safeParse(record[slot]);
    if (parsed.success) out[slot] = parsed.data;
  }
  return out;
}

function pickLlmBaseUrls(raw: unknown): Record<LlmProvider, string> {
  const out = emptyLlmBaseUrls();
  if (!raw || typeof raw !== 'object') return out;
  const record = raw as Record<string, unknown>;
  for (const provider of LLM_PROVIDERS) {
    const parsed = LlmBaseUrlsSchema.shape[provider].safeParse(record[provider]);
    if (parsed.success) out[provider] = parsed.data;
  }
  return out;
}

/**
 * Parses unknown storage input into a validated `Settings` object. v1 objects are migrated first;
 * if storage was partially corrupted, valid individual fields are recovered onto
 * `DEFAULT_SETTINGS`.
 */
export function parseSettings(raw: unknown): Settings {
  let input = raw;
  if (isV1Settings(raw)) {
    input = migrateSettingsV1(raw).settings;
  }

  const full = SettingsSchema.safeParse(input);
  if (full.success) {
    return cloneSettings(full.data);
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return cloneSettings(DEFAULT_SETTINGS);
  }

  const record = input as Record<string, unknown>;
  const shape = SettingsSchema.shape;

  function pick<K extends keyof Settings>(
    key: K,
    schema: { safeParse(v: unknown): { success: true; data: Settings[K] } | { success: false } },
  ): Settings[K] {
    const parsed = schema.safeParse(record[key]);
    return parsed.success ? parsed.data : DEFAULT_SETTINGS[key];
  }

  return {
    enabled: pick('enabled', shape.enabled),
    nativeLang: pick('nativeLang', shape.nativeLang),
    targetLang: pick('targetLang', shape.targetLang),
    level: pick('level', shape.level),
    depth: pick('depth', shape.depth),
    style: pick('style', shape.style),
    densityPercent: pick('densityPercent', shape.densityPercent),
    confidenceThreshold: pick('confidenceThreshold', shape.confidenceThreshold),
    readingMode: pick('readingMode', shape.readingMode),
    settingsVersion: 2,
    wordSenseProvider: pick('wordSenseProvider', shape.wordSenseProvider),
    wordSenseModel: pick('wordSenseModel', shape.wordSenseModel),
    translationProvider: pick('translationProvider', shape.translationProvider),
    translationModel: pick('translationModel', shape.translationModel),
    apiKeys: pickApiKeys(record.apiKeys),
    llmBaseUrls: pickLlmBaseUrls(record.llmBaseUrls),
    systemOneUrl: pick('systemOneUrl', shape.systemOneUrl),
    cloudBaseUrl: pick('cloudBaseUrl', shape.cloudBaseUrl),
    disabledHosts: [...pick('disabledHosts', shape.disabledHosts)],
    ankiConnectEnabled: pick('ankiConnectEnabled', shape.ankiConnectEnabled),
    ankiDeckName: pick('ankiDeckName', shape.ankiDeckName),
    ankiNoteType: pick('ankiNoteType', shape.ankiNoteType),
    onboardingComplete: pick('onboardingComplete', shape.onboardingComplete),
  };
}

/**
 * Strips keys and endpoint URLs before exporting settings into portable JSON backups or sending
 * dashboard state to UI surfaces.
 */
export function sanitizeSettingsForBackup(settings: Settings): BackupSettings {
  const {
    apiKeys: _omittedApiKeys,
    cloudBaseUrl: _omittedCloudBaseUrl,
    llmBaseUrls: _omittedLlmBaseUrls,
    systemOneUrl: _omittedSystemOneUrl,
    ...safe
  } = settings;
  return { ...safe, disabledHosts: [...safe.disabledHosts] };
}

/** Which providers have a key stored, for UI that must not see the keys. */
export function configuredKeySlots(settings: Settings): KeySlot[] {
  return KEY_SLOTS.filter((slot) => settings.apiKeys[slot].trim().length > 0);
}

/**
 * Returns true if `hostname` matches an excluded host or one of its subdomains.
 */
export function isHostDisabled(hostname: string, disabledHosts: readonly string[]): boolean {
  const normalizedHost = hostname.trim().toLowerCase();
  if (!normalizedHost) {
    return false;
  }
  return disabledHosts.some((entry) => {
    const pattern = entry.trim().toLowerCase().replace(/^\*\./, '');
    if (!pattern) {
      return false;
    }
    return normalizedHost === pattern || normalizedHost.endsWith(`.${pattern}`);
  });
}

/**
 * Loads validated settings from `chrome.storage.local` (or an injected storage adapter).
 */
export async function getSettings(storage: StorageAreaLike = getDefaultStorageArea()): Promise<Settings> {
  const result = await storage.get(SETTINGS_STORAGE_KEY);
  const raw = result[SETTINGS_STORAGE_KEY];
  if (raw === undefined) {
    return {
      ...cloneSettings(DEFAULT_SETTINGS),
      nativeLang: detectBrowserUiLanguage(),
    };
  }
  return parseSettings(raw);
}

/**
 * Copies a stored v1 object aside once, before the first v2 write replaces it. A failed copy stops
 * the save, so v1 is never overwritten without its copy.
 */
async function backUpV1SettingsOnce(
  raw: unknown,
  next: Settings,
  storage: StorageAreaLike,
): Promise<void> {
  if (!isV1Settings(raw)) return;
  if (migrateSettingsV1(raw).keyConflict) {
    // Logged here, once, rather than on every read; both keys stay in the copy below.
    logger.warn('settings.migration_key_conflict', { slot: 'gemini' });
  }
  const existing = await storage.get(SETTINGS_V1_BACKUP_STORAGE_KEY);
  if (existing[SETTINGS_V1_BACKUP_STORAGE_KEY] === undefined) {
    await storage.set({ [SETTINGS_V1_BACKUP_STORAGE_KEY]: raw });
  }
  logger.info('settings.migrated', {
    from: 1,
    to: 2,
    wordSenseProvider: next.wordSenseProvider,
    translationProvider: next.translationProvider,
  });
}

/**
 * Keys the user cleared or replaced must not live on in the v1 copy. A failed scrub stops the save,
 * so the old key is never left behind silently.
 */
async function scrubReplacedKeysFromV1Copy(
  current: Settings,
  merged: Settings,
  storage: StorageAreaLike,
): Promise<void> {
  const replaced = new Set(
    KEY_SLOTS.filter((slot) => current.apiKeys[slot] && current.apiKeys[slot] !== merged.apiKeys[slot]).map(
      (slot) => current.apiKeys[slot],
    ),
  );
  if (replaced.size === 0) return;
  const copy = (await storage.get(SETTINGS_V1_BACKUP_STORAGE_KEY))[SETTINGS_V1_BACKUP_STORAGE_KEY];
  if (typeof copy !== 'object' || copy === null || Array.isArray(copy)) return;
  const scrubbed: Record<string, unknown> = { ...(copy as Record<string, unknown>) };
  let changed = false;
  for (const field of ['apiKey', 'decisionApiKey']) {
    const value = scrubbed[field];
    if (typeof value === 'string' && replaced.has(value.trim())) {
      scrubbed[field] = '';
      changed = true;
    }
  }
  if (changed) {
    await storage.set({ [SETTINGS_V1_BACKUP_STORAGE_KEY]: scrubbed });
  }
}

/** A settings update; key and base-URL maps may name only the slots that change. */
export type SettingsPatch = Partial<Omit<Settings, 'apiKeys' | 'llmBaseUrls'>> & {
  apiKeys?: Partial<Record<KeySlot, string>>;
  llmBaseUrls?: Partial<Record<LlmProvider, string>>;
};

/**
 * Pairs with the check in migrateSettingsV1: a save changes only the key slots its patch names.
 */
function assertUnpatchedKeysKept(current: Settings, merged: Settings, patch: SettingsPatch): void {
  for (const slot of KEY_SLOTS) {
    if (patch.apiKeys?.[slot] === undefined && merged.apiKeys[slot] !== current.apiKeys[slot]) {
      throw new InlayInvariantError(`saveSettings changed the ${slot} key without being asked to`);
    }
  }
}

/**
 * Merges a partial update with current settings, validates via Zod, and persists atomically.
 * Key slots merge one by one, so a patch only replaces the keys it names.
 */
export async function saveSettings(
  patch: SettingsPatch,
  storage: StorageAreaLike = getDefaultStorageArea(),
): Promise<Settings> {
  const raw = (await storage.get(SETTINGS_STORAGE_KEY))[SETTINGS_STORAGE_KEY];
  if (isNewerSettings(raw)) {
    throw new InlayError(
      'conflict',
      'These settings were saved by a newer version of Inlay. Update Inlay before changing them.',
    );
  }
  const current = parseSettings(raw);
  const merged = SettingsSchema.parse({
    ...current,
    ...patch,
    apiKeys: { ...current.apiKeys, ...patch.apiKeys },
    llmBaseUrls: { ...current.llmBaseUrls, ...patch.llmBaseUrls },
    disabledHosts:
      patch.disabledHosts !== undefined ? [...patch.disabledHosts] : [...current.disabledHosts],
  });
  assertUnpatchedKeysKept(current, merged, patch);
  await backUpV1SettingsOnce(raw, merged, storage);
  await scrubReplacedKeysFromV1Copy(current, merged, storage);
  await storage.set({ [SETTINGS_STORAGE_KEY]: merged });
  return cloneSettings(merged);
}
