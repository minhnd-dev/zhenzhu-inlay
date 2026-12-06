import { BYOK_PROVIDER_PRESETS, defaultWordSenseModel } from '../shared/settings.js';
import {
  type KeySlot,
  type LlmProvider,
  type Settings,
  type TranslationProvider,
  type WordSenseProvider,
} from '../shared/types.js';
import { createAnthropicTransport } from './providers/anthropic.js';
import {
  disambiguateOverChat,
  extractPhrasesOverChat,
  testChatTransport,
  translateOverChat,
  type ChatTransport,
  type PhraseChatInput,
  type TranslateChatInput,
  type WsdChatInput,
} from './providers/chat-transport.js';
import { clampExtensionVersion } from './providers/cloud-client.js';
import { type DecisionEndpoint, type WsdDecisionResult } from './providers/gemini-decision.js';
import {
  disambiguateWithGeminiFlash,
  extractAndTranslatePhrases,
  testGeminiTranslateKey,
  translateSentencesForI1,
} from './providers/gemini-translate.js';
import { type HttpDeps } from './providers/http.js';
import { createOpenAiCompatTransport } from './providers/openai-compat.js';
import {
  type ExtractedBlockPhrasesOutput,
  type TranslatedSentenceOutput,
} from './providers/shared-prompts.js';

export function getRuntimeExtensionVersion(): string {
  // Outside an extension (tests) there is no manifest; clampExtensionVersion supplies the fallback.
  const raw =
    typeof chrome !== 'undefined' && chrome.runtime?.getManifest
      ? chrome.runtime.getManifest().version
      : undefined;
  return clampExtensionVersion(raw);
}

/** Unsaved values from the Settings form, used by "Test connection" before the user saves. */
export interface ProviderOverrides {
  wordSenseProvider?: WordSenseProvider;
  wordSenseModel?: string;
  translationProvider?: TranslationProvider;
  translationModel?: string;
  apiKeys?: Partial<Record<KeySlot, string>>;
  llmBaseUrls?: Partial<Record<LlmProvider, string>>;
  systemOneUrl?: string;
}

export function applyProviderOverrides(settings: Settings, overrides: ProviderOverrides): Settings {
  return {
    ...settings,
    wordSenseProvider: overrides.wordSenseProvider ?? settings.wordSenseProvider,
    wordSenseModel: overrides.wordSenseModel ?? settings.wordSenseModel,
    translationProvider: overrides.translationProvider ?? settings.translationProvider,
    translationModel: overrides.translationModel ?? settings.translationModel,
    apiKeys: { ...settings.apiKeys, ...overrides.apiKeys },
    llmBaseUrls: { ...settings.llmBaseUrls, ...overrides.llmBaseUrls },
    systemOneUrl: overrides.systemOneUrl ?? settings.systemOneUrl,
  };
}

/** One of the user's LLMs, resolved for a section. */
export interface LlmConfig {
  provider: LlmProvider;
  /** Key for this provider, trimmed ('' when none). */
  apiKey: string;
  /** The base URL the user typed, trimmed ('' means the provider's default). */
  customBaseUrl: string;
  baseUrl: string;
  model: string;
}

export function resolveLlmConfig(settings: Settings, provider: LlmProvider, model: string): LlmConfig {
  const preset = BYOK_PROVIDER_PRESETS[provider];
  const customBaseUrl = settings.llmBaseUrls[provider].trim();
  return {
    provider,
    apiKey: settings.apiKeys[provider].trim(),
    customBaseUrl,
    baseUrl: customBaseUrl || preset.defaultBaseUrl,
    model: model.trim() || preset.defaultModel,
  };
}

/** A custom endpoint (often a local model server) may work without any key. */
export function hasLlmCredential(config: LlmConfig): boolean {
  return config.apiKey.length > 0 || (config.provider === 'custom' && config.customBaseUrl.length > 0);
}

/** How word senses are decided; `unconfigured` carries a message the user can act on. */
export type WordSenseRoute =
  | { kind: 'inlay_cloud' }
  | { kind: 'decision'; endpoint: DecisionEndpoint }
  | { kind: 'llm'; llm: LlmConfig }
  | { kind: 'unconfigured'; message: string };

/** How phrases and sentences are translated; `unconfigured` carries a message the user can act on. */
export type TranslationRoute =
  | { kind: 'inlay_cloud' }
  | { kind: 'llm'; llm: LlmConfig }
  | { kind: 'unconfigured'; message: string };

function missingKey(label: string, section: string): { kind: 'unconfigured'; message: string } {
  return { kind: 'unconfigured', message: `${section} uses ${label}: add its API key in Settings.` };
}

export function resolveWordSense(settings: Settings): WordSenseRoute {
  const provider = settings.wordSenseProvider;
  const model = settings.wordSenseModel.trim() || defaultWordSenseModel(provider);
  switch (provider) {
    case 'inlay_cloud':
      return { kind: 'inlay_cloud' };
    case 'gemini_decision': {
      const apiKey = settings.apiKeys.gemini.trim();
      return apiKey
        ? { kind: 'decision', endpoint: { dialect: 'gemini', apiKey, model } }
        : missingKey('Gemini Decisions', 'Word sense');
    }
    case 'system_one': {
      const url = settings.systemOneUrl.trim();
      const apiKey = settings.apiKeys.system_one.trim();
      if (!url || !apiKey) {
        return {
          kind: 'unconfigured',
          message: 'Word sense uses System One: add its endpoint URL and API key in Settings.',
        };
      }
      return { kind: 'decision', endpoint: { dialect: 'system_one', url, apiKey, model } };
    }
    default: {
      const llm = resolveLlmConfig(settings, provider, model);
      return hasLlmCredential(llm)
        ? { kind: 'llm', llm }
        : missingKey(BYOK_PROVIDER_PRESETS[provider].label, 'Word sense');
    }
  }
}

export function resolveTranslation(settings: Settings): TranslationRoute {
  const provider = settings.translationProvider;
  if (provider === 'inlay_cloud') {
    return { kind: 'inlay_cloud' };
  }
  const llm = resolveLlmConfig(settings, provider, settings.translationModel);
  return hasLlmCredential(llm)
    ? { kind: 'llm', llm }
    : missingKey(BYOK_PROVIDER_PRESETS[provider].label, 'Translation');
}

/**
 * The decision model that picks which sentences are worth translating: the word-sense model when
 * it is a decision model. Null means the local heuristic (LLM word sense, or Inlay Cloud, which
 * has no triage endpoint).
 */
export function resolveTriageEndpoint(settings: Settings): DecisionEndpoint | null {
  const route = resolveWordSense(settings);
  return route.kind === 'decision' ? route.endpoint : null;
}

/** The user's own LLM, whichever provider they picked. */
export interface ByokLlm {
  readonly label: string;
  readonly model: string;
  disambiguate(input: WsdChatInput): Promise<WsdDecisionResult[]>;
  extractPhrases(input: PhraseChatInput): Promise<ExtractedBlockPhrasesOutput[]>;
  translate(input: TranslateChatInput): Promise<TranslatedSentenceOutput[]>;
  testConnection(): Promise<void>;
}

/** Throws the provider's own error (missing key, bad base URL) before any request is made. */
export function createByokLlm(config: LlmConfig, deps: HttpDeps): ByokLlm {
  const { provider } = config;
  switch (provider) {
    case 'gemini':
      return createGeminiLlm(config, deps);
    case 'anthropic':
      return chatLlm(
        createAnthropicTransport(
          { apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model },
          deps,
        ),
        config.model,
        deps,
      );
    case 'openrouter':
    case 'openai':
    case 'deepseek':
    case 'custom':
      return chatLlm(
        createOpenAiCompatTransport(
          { provider, apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model },
          deps,
        ),
        config.model,
        deps,
      );
    default: {
      const unknownProvider: never = provider;
      throw new Error(`Unhandled BYOK provider: ${String(unknownProvider)}`);
    }
  }
}

function chatLlm(transport: ChatTransport, model: string, deps: HttpDeps): ByokLlm {
  return {
    label: transport.label,
    model,
    disambiguate: (input) => disambiguateOverChat(transport, input),
    extractPhrases: (input) => extractPhrasesOverChat(transport, input),
    translate: (input) => translateOverChat(transport, input),
    testConnection: async () => {
      await testChatTransport(transport, deps.nowFn);
    },
  };
}

function createGeminiLlm(config: LlmConfig, deps: HttpDeps): ByokLlm {
  const { apiKey, model } = config;
  return {
    label: BYOK_PROVIDER_PRESETS.gemini.label,
    model,
    // Word sense on a Gemini LLM: Flash decides word senses itself.
    disambiguate: (input) => disambiguateWithGeminiFlash({ apiKey, model, ...input }, deps),
    extractPhrases: (input) => extractAndTranslatePhrases({ apiKey, model, ...input }, deps),
    translate: (input) => translateSentencesForI1({ apiKey, model, ...input }, deps),
    testConnection: async () => {
      await testGeminiTranslateKey(apiKey, model, deps);
    },
  };
}
