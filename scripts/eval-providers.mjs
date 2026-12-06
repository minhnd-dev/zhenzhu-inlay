// @ts-check
/**
 * Upstream clients shared by the manual fixture evals (`eval:wsd`, `eval:i1`).
 *
 * Credentials come from the environment, or from a git-ignored `.env.local` next to package.json:
 *   GEMINI_API_KEY          Gemini Decisions + Gemini translate
 *   CLOUDFLARE_ACCOUNT_ID   Workers AI account
 *   CLOUDFLARE_API_TOKEN    Workers AI token (Workers AI permission only)
 *   DEEPSEEK_API_KEY        DeepSeek platform key (eval only: production stays on Workers AI)
 */

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4/accounts';
const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/chat/completions';

/** Prices in USD per 1M tokens, used only to print cost estimates. */
export const PRICES_PER_M_USD = {
  'gemini-decision-1': { input: 0.1, output: 0 },
  'clef-flash': { input: 0.038, output: 0 },
  clef: { input: 0.24, output: 0 },
  // Standard rate from 2027-01-01 (introductory pricing ends 2026-12-31).
  'gemini-3.8-flash': { input: 1.5, output: 7.5 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
  '@cf/deepseek-ai/deepseek-v4.1-flash-1017': { input: 0.3, output: 1.2 },
  // Same weights (DeepSeek-V4.1-Flash-1017). Peak cache-miss rate; off-peak is half.
  'deepseek-flash': { input: 0.3, output: 1.2 },
};

/**
 * @param {string} model
 * @param {number} inputTokens
 * @param {number} outputTokens
 */
export function estimateCostUsd(model, inputTokens, outputTokens) {
  const price = /** @type {Record<string, { input: number, output: number }>} */ (PRICES_PER_M_USD)[model];
  if (!price) return null;
  return (inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output;
}

/** Loads `.env.local` (git-ignored) when present; real environment variables win. */
export function loadLocalEnv() {
  const envPath = fileURLToPath(new URL('../.env.local', import.meta.url));
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

/**
 * @param {string} name
 */
export function readEnv(name) {
  return (process.env[name] ?? '').trim();
}

export function hasGemini() {
  return readEnv('GEMINI_API_KEY').length > 0;
}

export function hasDeepSeek() {
  return readEnv('DEEPSEEK_API_KEY').length > 0;
}

export function hasCloudflare() {
  return readEnv('CLOUDFLARE_ACCOUNT_ID').length > 0 && readEnv('CLOUDFLARE_API_TOKEN').length > 0;
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function readCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Cloudflare's REST API may wrap model output in `{ result, success, errors }`; the model docs do
 * not say, so both shapes are accepted.
 * @param {Record<string, unknown>} raw
 */
function unwrapCloudflare(raw) {
  if (raw.success === false) {
    throw new Error(`Cloudflare reported failure: ${describeCloudflareErrors(raw)}`);
  }
  return asRecord(raw.result) ?? raw;
}

/**
 * @param {Record<string, unknown> | null} raw
 */
function describeCloudflareErrors(raw) {
  const errors = Array.isArray(raw?.errors) ? raw.errors : [];
  const parts = errors
    .map((e) => {
      const rec = asRecord(e);
      if (!rec) return '';
      const code = rec.code !== undefined ? `${String(rec.code)} ` : '';
      return typeof rec.message === 'string' ? `${code}${rec.message}` : code.trim();
    })
    .filter((s) => s.length > 0);
  return parts.length > 0 ? parts.join('; ') : 'no error detail';
}

/**
 * @param {Response} res
 */
async function describeHttpError(res) {
  let detail = '';
  try {
    const body = asRecord(await res.json());
    const geminiMsg = asRecord(body?.error)?.message;
    detail = typeof geminiMsg === 'string' ? geminiMsg : describeCloudflareErrors(body);
  } catch {
    // Non-JSON error body: the status code is all we report.
  }
  return `HTTP ${res.status}${detail ? ` — ${detail}` : ''}`;
}

/**
 * @typedef {Object} DecisionCall
 * @property {'gemini' | 'clef'} provider
 * @property {string} model  e.g. gemini-decision-1, clef-flash, clef
 * @property {string} input  shared prompt + delimited webpage text
 * @property {Record<string, unknown>} questions
 * @property {number} timeoutMs
 */

/**
 * @typedef {Object} DecisionResult
 * @property {Record<string, Record<string, unknown>>} answers
 * @property {number} inputTokens
 * @property {boolean} tokensEstimated
 * @property {number} latencyMs
 */

/**
 * Calls a System One style decision API. Gemini takes the shared text as `input`, Clef as `state`.
 * @param {DecisionCall} call
 * @returns {Promise<DecisionResult>}
 */
export async function callDecisions(call) {
  const isClef = call.provider === 'clef';
  const url = isClef
    ? `${CLOUDFLARE_API_BASE}/${encodeURIComponent(readEnv('CLOUDFLARE_ACCOUNT_ID'))}/ai/run/@cf/cloudflare/${call.model}`
    : GEMINI_DECISIONS_URL;
  /** @type {Record<string, string>} */
  const headers = isClef
    ? { 'content-type': 'application/json', authorization: `Bearer ${readEnv('CLOUDFLARE_API_TOKEN')}` }
    : { 'content-type': 'application/json', 'x-goog-api-key': readEnv('GEMINI_API_KEY') };
  const body = isClef
    ? { model: call.model, state: call.input, questions: call.questions }
    : { model: call.model, input: call.input, questions: call.questions };
  const serialized = JSON.stringify(body);

  const startedAt = performance.now();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: serialized,
    signal: AbortSignal.timeout(call.timeoutMs),
  });
  // Headers can arrive before generation ends (DeepSeek streams keep-alive bytes), so this is
  // re-measured once the body is read.
  let latencyMs = Math.round(performance.now() - startedAt);
  if (!res.ok) {
    throw new Error(`${call.provider}/${call.model} decisions failed: ${await describeHttpError(res)} (${latencyMs} ms)`);
  }

  const rawJson = asRecord(await res.json());
  latencyMs = Math.round(performance.now() - startedAt);
  if (!rawJson) {
    throw new Error(`${call.provider}/${call.model} returned a non-object response.`);
  }
  const raw = isClef ? unwrapCloudflare(rawJson) : rawJson;
  const answers = asRecord(raw.answers);
  if (!answers) {
    throw new Error(`${call.provider}/${call.model} response has no answers.`);
  }

  const usage = asRecord(raw.usage);
  const reported =
    readCount(usage?.total_input_tokens) ??
    readCount(usage?.initial_input_tokens) ??
    readCount(usage?.input_tokens);
  return {
    answers: /** @type {Record<string, Record<string, unknown>>} */ (answers),
    inputTokens: reported ?? Math.ceil(serialized.length / 4),
    tokensEstimated: reported === null,
    latencyMs,
  };
}

/**
 * @typedef {Object} ChatJsonCall
 * @property {'gemini' | 'workers-ai' | 'deepseek'} provider
 * @property {string} model
 * @property {string} prompt
 * @property {Record<string, unknown>} jsonSchema
 * @property {number} maxOutputTokens
 * @property {number} timeoutMs
 */

/**
 * @typedef {Object} ChatJsonResult
 * @property {string} text
 * @property {number} inputTokens
 * @property {number} outputTokens  billed output, reasoning included
 * @property {number} reasoningTokens
 * @property {boolean} tokensEstimated
 * @property {number} latencyMs
 * @property {string} finishReason
 */

/**
 * @param {string} model
 */
function geminiThinkingConfig(model) {
  const lower = model.toLowerCase();
  if (lower.startsWith('gemini-3') || lower.startsWith('gemini-4')) return { thinkingLevel: 'LOW' };
  if (lower.startsWith('gemini-2.5')) return { thinkingBudget: 0 };
  return undefined;
}

/**
 * One structured-JSON generation call with reasoning kept low or off.
 * @param {ChatJsonCall} call
 * @returns {Promise<ChatJsonResult>}
 */
export async function callChatJson(call) {
  switch (call.provider) {
    case 'gemini':
      return callGeminiJson(call);
    case 'workers-ai':
      return callWorkersAiJson(call);
    case 'deepseek':
      return callDeepSeekJson(call);
  }
}

/**
 * @param {ChatJsonCall} call
 * @returns {Promise<ChatJsonResult>}
 */
async function callGeminiJson(call) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(call.model)}:generateContent`;
  const thinkingConfig = geminiThinkingConfig(call.model);
  const serialized = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: call.prompt }] }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: call.maxOutputTokens,
      responseMimeType: 'application/json',
      responseJsonSchema: call.jsonSchema,
      ...(thinkingConfig ? { thinkingConfig } : {}),
    },
  });

  const startedAt = performance.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': readEnv('GEMINI_API_KEY') },
    body: serialized,
    signal: AbortSignal.timeout(call.timeoutMs),
  });
  // Headers can arrive before generation ends (DeepSeek streams keep-alive bytes), so this is
  // re-measured once the body is read.
  let latencyMs = Math.round(performance.now() - startedAt);
  if (!res.ok) {
    throw new Error(`gemini/${call.model} failed: ${await describeHttpError(res)} (${latencyMs} ms)`);
  }

  const raw = asRecord(await res.json()) ?? {};
  latencyMs = Math.round(performance.now() - startedAt);
  const candidate = asRecord(Array.isArray(raw.candidates) ? raw.candidates[0] : null);
  const parts = Array.isArray(asRecord(candidate?.content)?.parts) ? /** @type {unknown[]} */ (asRecord(candidate?.content)?.parts) : [];
  const text = parts
    .map((p) => {
      const t = asRecord(p)?.text;
      return typeof t === 'string' ? t : '';
    })
    .join('')
    .trim();
  const meta = asRecord(raw.usageMetadata);
  const input = readCount(meta?.promptTokenCount);
  const output = readCount(meta?.candidatesTokenCount) ?? 0;
  const thoughts = readCount(meta?.thoughtsTokenCount) ?? 0;
  return {
    text,
    inputTokens: input ?? Math.ceil(serialized.length / 4),
    outputTokens: output + thoughts,
    reasoningTokens: thoughts,
    tokensEstimated: input === null,
    latencyMs,
    finishReason: typeof candidate?.finishReason === 'string' ? candidate.finishReason : 'unknown',
  };
}

/**
 * @param {ChatJsonCall} call
 * @returns {Promise<ChatJsonResult>}
 */
async function callWorkersAiJson(call) {
  const url = `${CLOUDFLARE_API_BASE}/${encodeURIComponent(readEnv('CLOUDFLARE_ACCOUNT_ID'))}/ai/run/${call.model}`;
  const serialized = JSON.stringify({
    messages: [{ role: 'user', content: call.prompt }],
    temperature: 0.2,
    max_completion_tokens: call.maxOutputTokens,
    // The model page says reasoning defaults to "high"; translation does not need it.
    reasoning_effort: 'none',
    chat_template_kwargs: { enable_thinking: false },
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'inlay_translation', schema: call.jsonSchema, strict: true },
    },
  });

  const startedAt = performance.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${readEnv('CLOUDFLARE_API_TOKEN')}` },
    body: serialized,
    signal: AbortSignal.timeout(call.timeoutMs),
  });
  // Headers can arrive before generation ends (DeepSeek streams keep-alive bytes), so this is
  // re-measured once the body is read.
  let latencyMs = Math.round(performance.now() - startedAt);
  if (!res.ok) {
    throw new Error(`workers-ai/${call.model} failed: ${await describeHttpError(res)} (${latencyMs} ms)`);
  }

  const rawJson = asRecord(await res.json());
  latencyMs = Math.round(performance.now() - startedAt);
  if (!rawJson) {
    throw new Error(`workers-ai/${call.model} returned a non-object response.`);
  }
  const raw = unwrapCloudflare(rawJson);
  const choice = asRecord(Array.isArray(raw.choices) ? raw.choices[0] : null);
  const message = asRecord(choice?.message);
  // Some Workers AI text models answer with `{ response }` instead of OpenAI-style choices.
  const content = typeof message?.content === 'string' ? message.content : typeof raw.response === 'string' ? raw.response : '';
  const usage = asRecord(raw.usage);
  const input = readCount(usage?.prompt_tokens);
  const output = readCount(usage?.completion_tokens) ?? 0;
  const reasoning = readCount(asRecord(usage?.completion_tokens_details)?.reasoning_tokens) ?? 0;
  return {
    text: content.trim(),
    inputTokens: input ?? Math.ceil(serialized.length / 4),
    outputTokens: output,
    reasoningTokens: reasoning,
    tokensEstimated: input === null,
    latencyMs,
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : 'unknown',
  };
}

/**
 * DeepSeek platform API. It offers only `json_object` (no `json_schema`), so the schema goes into
 * the prompt and the caller's structural checks catch drift.
 * @param {ChatJsonCall} call
 * @returns {Promise<ChatJsonResult>}
 */
async function callDeepSeekJson(call) {
  const serialized = JSON.stringify({
    model: call.model,
    messages: [
      {
        role: 'system',
        content: `Answer with a single JSON object that matches this JSON schema:\n${JSON.stringify(call.jsonSchema)}`,
      },
      { role: 'user', content: call.prompt },
    ],
    temperature: 0.2,
    max_tokens: call.maxOutputTokens,
    thinking: { type: 'disabled' },
    response_format: { type: 'json_object' },
  });

  const startedAt = performance.now();
  const res = await fetch(DEEPSEEK_CHAT_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${readEnv('DEEPSEEK_API_KEY')}` },
    body: serialized,
    signal: AbortSignal.timeout(call.timeoutMs),
  });
  // Headers can arrive before generation ends (DeepSeek streams keep-alive bytes), so this is
  // re-measured once the body is read.
  let latencyMs = Math.round(performance.now() - startedAt);
  if (!res.ok) {
    throw new Error(`deepseek/${call.model} failed: ${await describeHttpError(res)} (${latencyMs} ms)`);
  }

  const raw = asRecord(await res.json());
  latencyMs = Math.round(performance.now() - startedAt);
  if (!raw) {
    throw new Error(`deepseek/${call.model} returned a non-object response.`);
  }
  const choice = asRecord(Array.isArray(raw.choices) ? raw.choices[0] : null);
  const message = asRecord(choice?.message);
  const content = typeof message?.content === 'string' ? message.content : '';
  const usage = asRecord(raw.usage);
  const input = readCount(usage?.prompt_tokens);
  const output = readCount(usage?.completion_tokens) ?? 0;
  const reasoning = readCount(asRecord(usage?.completion_tokens_details)?.reasoning_tokens) ?? 0;
  return {
    text: content.trim(),
    inputTokens: input ?? Math.ceil(serialized.length / 4),
    outputTokens: output,
    reasoningTokens: reasoning,
    tokensEstimated: input === null,
    latencyMs,
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : 'unknown',
  };
}
