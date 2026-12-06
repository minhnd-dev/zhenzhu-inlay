import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, vi, type Mock } from 'vitest';
import { handleExtensionMessage } from '../background/index.js';
import { type BackgroundDeps } from '../background/deps.js';
import { IN_PROCESS_SENDER } from '../background/sender-gate.js';
import { openInlayDb, type InlayDB } from '../shared/db.js';
import { DEFAULT_SETTINGS, saveSettings, type StorageAreaLike } from '../shared/settings.js';
import type {
  ExtensionMessage,
  ExtensionResponse,
  KeySlot,
  LlmProvider,
  Settings,
} from '../shared/types.js';
import { makeMemoryStorage } from './memory-storage.js';

export type InProcessDeps = Omit<BackgroundDeps, 'sender'>;

/** Sends a message to the background router as the extension itself (see sender-gate.test.ts). */
export function handleInProcess<T extends ExtensionMessage>(
  msg: T,
  deps?: InProcessDeps,
): Promise<ExtensionResponse<T['type']>>;
export function handleInProcess(msg: unknown, deps?: InProcessDeps): Promise<ExtensionResponse>;
export function handleInProcess(msg: unknown, deps: InProcessDeps = {}): Promise<ExtensionResponse> {
  return handleExtensionMessage(msg, { ...deps, sender: IN_PROCESS_SENDER });
}

/** Gives every test in the calling file an empty IndexedDB. */
export function useFreshIndexedDb(): void {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });
}

let dbCounter = 0;

/** A real (fake-indexeddb) Inlay database and an in-memory chrome.storage area. */
export async function openTestDb(): Promise<{ db: InlayDB; storage: StorageAreaLike }> {
  dbCounter += 1;
  const storage = makeMemoryStorage();
  const db = await openInlayDb({ dbName: `inlay_bg_test_${dbCounter}`, storage });
  return { db, storage };
}

/** Settings overrides for tests; keys and base URLs name only the providers a test uses. */
export type TestSettingsOverrides = Omit<Partial<Settings>, 'apiKeys' | 'llmBaseUrls'> & {
  apiKeys?: Partial<Record<KeySlot, string>>;
  llmBaseUrls?: Partial<Record<LlmProvider, string>>;
};

export async function saveTestSettings(
  storage: StorageAreaLike,
  overrides: TestSettingsOverrides,
): Promise<void> {
  await saveSettings(
    {
      ...DEFAULT_SETTINGS,
      ...overrides,
      apiKeys: { ...DEFAULT_SETTINGS.apiKeys, ...overrides.apiKeys },
      llmBaseUrls: { ...DEFAULT_SETTINGS.llmBaseUrls, ...overrides.llmBaseUrls },
    },
    storage,
  );
}

/** Both sections on Inlay Cloud (the default). */
export const INLAY_CLOUD_SETTINGS: TestSettingsOverrides = {
  wordSenseProvider: 'inlay_cloud',
  translationProvider: 'inlay_cloud',
};

/** One Gemini key: Gemini Decisions picks word senses, Gemini Flash translates. */
export function ownGeminiSettings(apiKey: string): TestSettingsOverrides {
  return { wordSenseProvider: 'gemini_decision', translationProvider: 'gemini', apiKeys: { gemini: apiKey } };
}

/** One LLM does both sections with the given key (and model, '' = its default). */
export function ownLlmSettings(provider: LlmProvider, apiKey: string, model = ''): TestSettingsOverrides {
  return {
    wordSenseProvider: provider,
    wordSenseModel: model,
    translationProvider: provider,
    translationModel: model,
    apiKeys: { [provider]: apiKey },
  };
}

export interface DecisionsQuestion {
  type: string;
  choices?: string[];
  instructions?: string;
}

export interface DecisionsRequest {
  url: string;
  input: string;
  questions: Record<string, DecisionsQuestion>;
}

type DecisionsAnswer = Record<string, unknown>;

/**
 * A Gemini Decisions endpoint that answers every question it is asked and records each request.
 * By default every word sense question gets the "finance" sense with high confidence; an answer
 * function returning undefined leaves that question out, like a model that skips one.
 */
export function fakeGeminiDecisions(
  answer: (questionId: string, question: DecisionsQuestion) => DecisionsAnswer | undefined = () => ({
    type: 'choice',
    choice: 'finance',
    confidence: 0.96,
  }),
): { fetchFn: Mock<typeof fetch>; requests: DecisionsRequest[] } {
  const requests: DecisionsRequest[] = [];
  const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      input?: string;
      questions?: Record<string, DecisionsQuestion>;
    };
    const questions = body.questions ?? {};
    requests.push({ url: String(url), input: body.input ?? '', questions });
    const answers: Record<string, DecisionsAnswer> = {};
    for (const [id, question] of Object.entries(questions)) {
      const given = answer(id, question);
      if (given !== undefined) answers[id] = given;
    }
    return new Response(JSON.stringify({ answers }), { status: 200 });
  });
  return { fetchFn, requests };
}

/**
 * Wraps a database so every operation on the L1 cache store rejects, like a corrupted or
 * unavailable store, while every other store keeps working.
 */
export function withBrokenL1Cache(db: InlayDB): InlayDB {
  const broken = () => Promise.reject(new DOMException('l1_cache is unavailable', 'UnknownError'));
  return new Proxy(db, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const stores = Array.isArray(args[0]) ? args[0] : [args[0]];
        if (stores.includes('l1_cache')) {
          if (prop === 'transaction') throw new DOMException('l1_cache is unavailable', 'UnknownError');
          return broken();
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
