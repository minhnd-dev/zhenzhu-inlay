import { z } from 'zod';
import { InlayError } from '../../shared/errors.js';
import type {
  NativeLang,
  ProficiencyLevel,
  SourceLang,
  TargetLang,
  TranslationStyle,
} from '../../shared/types.js';
import type { WsdAnchoredSpan, WsdDecisionResult } from './gemini-decision.js';
import {
  MAX_PHRASE_BLOCKS_PER_CALL,
  MAX_TRANSLATE_SENTENCES_PER_CALL,
  buildPhraseExtractionPrompt,
  buildTranslatePrompt,
  buildWsdJsonPrompt,
  parsePhraseExtractionJsonPayload,
  parseTranslateJsonPayload,
  parseWsdJsonDecisions,
  type ExtractedBlockPhrasesOutput,
  type ExtractPhrasesBlockInput,
  type TranslatedSentenceOutput,
  type TranslateSentenceInputItem,
} from './shared-prompts.js';

/**
 * The operations Inlay runs over a generic chat LLM (Anthropic Messages, OpenAI-compatible chat
 * completions). Each provider only implements `send`; prompts, limits and output parsing live here
 * once.
 */
export type ChatOperation = 'wsd' | 'phrases' | 'translate' | 'health';

export interface ChatCall {
  operation: ChatOperation;
  prompt: string;
  timeoutMs: number;
  maxOutputTokens: number;
  temperature: number;
  /** Ask for a JSON object when the provider supports it; the output is parsed either way. */
  wantsJson: boolean;
}

export interface ChatTransport {
  /** Shown to the user in error messages, e.g. "OpenRouter". */
  readonly label: string;
  /** Sends one prompt and returns the model's text, already checked to be non-empty. */
  send(call: ChatCall): Promise<string>;
}

const CHAT_WSD_TIMEOUT_MS = 12_000;
const CHAT_TRANSLATE_TIMEOUT_MS = 20_000;
const CHAT_WSD_MAX_OUTPUT_TOKENS = 1024;
const CHAT_MAX_OUTPUT_TOKENS = 4096;
const CHAT_HEALTH_MAX_OUTPUT_TOKENS = 16;

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Parses a provider base URL. API keys travel in headers, so plain `http:` is refused unless the
 * user chose a custom endpoint (a local or LAN model server) or the host is this machine.
 */
export function parseProviderBaseUrl(
  rawBase: string,
  label: string,
  options: { allowPlainHttp: boolean },
): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawBase);
  } catch {
    throw new InlayError('invalid_request', `${label} base URL is invalid.`);
  }
  const isLoopback = LOOPBACK_HOSTNAMES.has(parsedUrl.hostname);
  if (parsedUrl.protocol === 'http:' && !options.allowPlainHttp && !isLoopback) {
    throw new InlayError(
      'invalid_request',
      `${label} base URL must use https so your API key is not sent unencrypted.`,
    );
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new InlayError('invalid_request', `${label} base URL must use http or https.`);
  }
  return rawBase.replace(/\/+$/, '');
}

/** Reads a provider response body and checks its envelope; failures are provider faults. */
export async function readProviderEnvelope<T>(
  response: Response,
  schema: z.ZodType<T>,
  label: string,
): Promise<T> {
  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch (err) {
    throw new InlayError('unavailable', `Invalid JSON from ${label} API.`, { cause: err });
  }
  const parsed = schema.safeParse(rawJson);
  if (!parsed.success) {
    throw new InlayError('unavailable', `${label} response envelope failed validation.`);
  }
  return parsed.data;
}

export function requireNonEmptyText(text: string, label: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new InlayError('unavailable', `${label} returned an empty response.`);
  }
  return trimmed;
}

export interface WsdChatInput {
  sourceLang: SourceLang;
  targetLang: TargetLang;
  anchoredText: string;
  spans: readonly WsdAnchoredSpan[];
}

/** Disambiguates anchored homonym spans. */
export async function disambiguateOverChat(
  transport: ChatTransport,
  input: WsdChatInput,
): Promise<WsdDecisionResult[]> {
  if (input.spans.length === 0) {
    return [];
  }
  const content = await transport.send({
    operation: 'wsd',
    prompt: buildWsdJsonPrompt(input),
    timeoutMs: CHAT_WSD_TIMEOUT_MS,
    maxOutputTokens: CHAT_WSD_MAX_OUTPUT_TOKENS,
    temperature: 0.1,
    wantsJson: true,
  });
  return parseWsdJsonDecisions(content, input.spans, transport.label);
}

export interface PhraseChatInput {
  sourceLang: SourceLang;
  glossLang?: NativeLang;
  targetLang: TargetLang;
  level: ProficiencyLevel;
  blocks: readonly ExtractPhrasesBlockInput[];
  dueHints?: readonly string[];
}

/** Extracts and translates 1–2 natural phrases per paragraph (Depth 2). */
export async function extractPhrasesOverChat(
  transport: ChatTransport,
  input: PhraseChatInput,
): Promise<ExtractedBlockPhrasesOutput[]> {
  if (input.blocks.length === 0) {
    return [];
  }
  const boundedBlocks = input.blocks.slice(0, MAX_PHRASE_BLOCKS_PER_CALL);
  const content = await transport.send({
    operation: 'phrases',
    prompt: buildPhraseExtractionPrompt({ ...input, blocks: boundedBlocks }),
    timeoutMs: CHAT_TRANSLATE_TIMEOUT_MS,
    maxOutputTokens: CHAT_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    wantsJson: true,
  });
  const allowedBlockIds = new Set(boundedBlocks.map((b) => b.blockId));
  return parsePhraseExtractionJsonPayload(content, allowedBlockIds, transport.label);
}

export interface TranslateChatInput {
  sourceLang: SourceLang;
  glossLang?: NativeLang;
  targetLang: TargetLang;
  style: TranslationStyle;
  level: ProficiencyLevel;
  sentences: readonly TranslateSentenceInputItem[];
  dueHints?: readonly string[];
}

/** Translates or simplifies candidate sentences into structured token arrays. */
export async function translateOverChat(
  transport: ChatTransport,
  input: TranslateChatInput,
): Promise<TranslatedSentenceOutput[]> {
  if (input.sentences.length === 0) {
    return [];
  }
  const boundedSentences = input.sentences.slice(0, MAX_TRANSLATE_SENTENCES_PER_CALL);
  const content = await transport.send({
    operation: 'translate',
    prompt: buildTranslatePrompt({ ...input, sentences: boundedSentences }),
    timeoutMs: CHAT_TRANSLATE_TIMEOUT_MS,
    maxOutputTokens: CHAT_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    wantsJson: true,
  });
  const allowedIds = new Set(boundedSentences.map((s) => s.sentenceId));
  return parseTranslateJsonPayload(content, allowedIds, transport.label);
}

/** Runs a tiny completion to check that the key, URL and model work. */
export async function testChatTransport(
  transport: ChatTransport,
  nowFn: () => number = Date.now,
): Promise<{ ok: boolean; latencyMs: number }> {
  const startedAt = nowFn();
  await transport.send({
    operation: 'health',
    prompt: 'Reply with OK.',
    timeoutMs: CHAT_WSD_TIMEOUT_MS,
    maxOutputTokens: CHAT_HEALTH_MAX_OUTPUT_TOKENS,
    temperature: 0,
    wantsJson: false,
  });
  return { ok: true, latencyMs: Math.max(0, nowFn() - startedAt) };
}
