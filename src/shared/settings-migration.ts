import { InlayInvariantError } from './errors.js';
import {
  ByokProviderSchema,
  DecisionProviderSchema,
  type KeySlot,
  type LlmProvider,
  type TranslationProvider,
  type WordSenseProvider,
} from './types.js';

/** v1 provider fields; v2 replaces them with per-section providers and per-provider keys. */
export const V1_PROVIDER_FIELDS = [
  'providerMode',
  'byokProvider',
  'byokBaseUrl',
  'byokModel',
  'apiKey',
  'decisionProvider',
  'decisionBaseUrl',
  'decisionApiKey',
  'decisionModel',
  'translateModel',
] as const;

const V1_DEFAULT_GEMINI_TRANSLATE_MODEL = 'gemini-3.8-flash';
const V1_DEFAULT_GEMINI_DECISION_MODEL = 'gemini-decision-1';
const V1_DEFAULT_SYSTEM_ONE_MODEL = 'clef-flash';

/**
 * The v1 Options page filled in the preset model and base URL whenever a provider was picked, so a
 * stored value equal to these defaults was not a choice and migrates to '' (follow the current
 * default). Frozen copy of the v1 presets; the custom base URL is always kept because v2 asks for
 * it explicitly.
 */
const V1_PRESET_DEFAULTS: Record<LlmProvider, { model: string; baseUrl: string }> = {
  gemini: { model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  openrouter: { model: 'google/gemini-2.5-flash', baseUrl: 'https://openrouter.ai/api/v1' },
  openai: { model: 'gpt-4.1-mini', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { model: 'claude-haiku-4-5', baseUrl: 'https://api.anthropic.com/v1' },
  deepseek: { model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' },
  custom: { model: 'qwen2.5:7b', baseUrl: '' },
};

export function emptyApiKeys(): Record<KeySlot, string> {
  return { gemini: '', openrouter: '', openai: '', anthropic: '', deepseek: '', custom: '', system_one: '' };
}

export function emptyLlmBaseUrls(): Record<LlmProvider, string> {
  return { gemini: '', openrouter: '', openai: '', anthropic: '', deepseek: '', custom: '' };
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

/** True for a stored settings object written before v2: v1 had no version field. */
export function isV1Settings(raw: unknown): raw is Record<string, unknown> {
  return isRecord(raw) && raw.settingsVersion === undefined;
}

/**
 * True for settings written by a later Inlay (after a rollback to this build). They are read
 * leniently, keeping each key, but never overwritten: this build cannot know what it would drop.
 */
export function isNewerSettings(raw: unknown): boolean {
  return isRecord(raw) && typeof raw.settingsVersion === 'number' && raw.settingsVersion > 2;
}

export interface V1Migration {
  /** The record with v1 provider fields replaced by v2 ones; other fields untouched. */
  settings: Record<string, unknown>;
  /** Two different Gemini keys (LLM and decisions) fit one slot; the LLM key was kept. */
  keyConflict: boolean;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Maps v1 provider settings onto v2 so the user keeps the setup that was in effect: the same LLM
 * translates, and word senses go to the decision model v1 would have used (or that LLM). Pure:
 * fields are only read leniently here; the v2 schema validates the result.
 */
export function migrateSettingsV1(v1: Record<string, unknown>): V1Migration {
  const llm: LlmProvider = ByokProviderSchema.safeParse(v1.byokProvider).data ?? 'gemini';
  const decisionProvider = DecisionProviderSchema.safeParse(v1.decisionProvider).data ?? 'gemini';
  const isCloud = v1.providerMode !== 'byok';

  const apiKeys = emptyApiKeys();
  apiKeys[llm] = text(v1.apiKey);
  const decisionKey = text(v1.decisionApiKey);
  let keyConflict = false;
  if (decisionKey) {
    if (decisionProvider === 'system_one') {
      apiKeys.system_one = decisionKey;
    } else if (!apiKeys.gemini) {
      apiKeys.gemini = decisionKey;
    } else if (apiKeys.gemini !== decisionKey) {
      keyConflict = true;
    }
  }

  const llmBaseUrls = emptyLlmBaseUrls();
  const byokBaseUrl = text(v1.byokBaseUrl);
  llmBaseUrls[llm] = byokBaseUrl === V1_PRESET_DEFAULTS[llm].baseUrl ? '' : byokBaseUrl;
  const systemOneUrl = text(v1.decisionBaseUrl);

  const v1TranslateModel = text(v1.translateModel);
  const byokModel = text(v1.byokModel);
  const translationModel =
    (byokModel === V1_PRESET_DEFAULTS[llm].model ? '' : byokModel) ||
    (llm === 'gemini' && v1TranslateModel !== V1_DEFAULT_GEMINI_TRANSLATE_MODEL ? v1TranslateModel : '');
  const decisionModel = text(v1.decisionModel);

  let wordSenseProvider: WordSenseProvider;
  let wordSenseModel: string;
  let translationProvider: TranslationProvider;
  if (isCloud) {
    wordSenseProvider = 'inlay_cloud';
    wordSenseModel = '';
    translationProvider = 'inlay_cloud';
  } else if (decisionProvider === 'gemini' && apiKeys.gemini) {
    wordSenseProvider = 'gemini_decision';
    wordSenseModel = decisionModel === V1_DEFAULT_GEMINI_DECISION_MODEL ? '' : decisionModel;
    translationProvider = llm;
  } else if (decisionProvider === 'system_one' && systemOneUrl && apiKeys.system_one) {
    wordSenseProvider = 'system_one';
    wordSenseModel = decisionModel === V1_DEFAULT_SYSTEM_ONE_MODEL ? '' : decisionModel;
    translationProvider = llm;
  } else {
    wordSenseProvider = llm;
    wordSenseModel = translationModel;
    translationProvider = llm;
  }

  const settings: Record<string, unknown> = { ...v1 };
  for (const field of V1_PROVIDER_FIELDS) {
    delete settings[field];
  }
  Object.assign(settings, {
    settingsVersion: 2,
    wordSenseProvider,
    wordSenseModel,
    translationProvider,
    translationModel: isCloud ? '' : translationModel,
    apiKeys,
    llmBaseUrls,
    systemOneUrl,
  });
  assertV1KeysKept(v1, apiKeys, keyConflict);
  return { settings, keyConflict };
}

/**
 * Pairs with the check in saveSettings: every v1 key reaches a v2 slot, except the decision key
 * that loses a Gemini conflict (it stays in the v1 copy).
 */
function assertV1KeysKept(
  v1: Record<string, unknown>,
  apiKeys: Record<KeySlot, string>,
  keyConflict: boolean,
): void {
  const stored = new Set(Object.values(apiKeys));
  const llmKey = text(v1.apiKey);
  const decisionKey = text(v1.decisionApiKey);
  if (llmKey && !stored.has(llmKey)) {
    throw new InlayInvariantError('settings migration dropped the v1 LLM key');
  }
  if (decisionKey && !keyConflict && !stored.has(decisionKey)) {
    throw new InlayInvariantError('settings migration dropped the v1 decision key');
  }
}
