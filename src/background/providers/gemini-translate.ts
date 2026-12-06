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
import { fetchWithBoundedRetry, httpDeps, type HttpDeps } from './http.js';
import {
  MAX_PHRASE_BLOCKS_PER_CALL,
  MAX_WSD_SPANS_PER_CALL,
  buildWsdJsonPrompt,
  parseWsdJsonDecisions,
  MAX_TRANSLATE_SENTENCES_PER_CALL,
  buildPhraseExtractionPrompt,
  buildTranslatePrompt,
  getGlossLanguageDescription,
  parsePhraseExtractionJsonPayload,
  parseTranslateJsonPayload,
  TranslateResponsePayloadSchema,
  type ExtractedBlockPhrasesOutput,
  type ExtractedPhraseItem,
  type ExtractPhrasesBlockInput,
  type TranslatedSentenceOutput,
  type TranslatedTokenOutput,
  type TranslateSentenceInputItem,
} from './shared-prompts.js';

const GEMINI_TRANSLATE_TIMEOUT_MS = 20_000;
const GEMINI_TRANSLATE_MAX_OUTPUT_TOKENS = 4096;
const GEMINI_WSD_MAX_OUTPUT_TOKENS = 1024;

export {
  buildPhraseExtractionPrompt,
  buildTranslatePrompt,
  getGlossLanguageDescription,
  TranslateResponsePayloadSchema,
  type ExtractedBlockPhrasesOutput,
  type ExtractedPhraseItem,
  type ExtractPhrasesBlockInput,
  type TranslatedSentenceOutput,
  type TranslatedTokenOutput,
  type TranslateSentenceInputItem,
};

function buildThinkingConfig(model: string): Record<string, unknown> | undefined {
  const lower = model.toLowerCase();
  if (lower.startsWith('gemini-3') || lower.startsWith('gemini-4')) {
    return { thinkingLevel: 'LOW' };
  }
  if (lower.startsWith('gemini-2.5')) {
    return { thinkingBudget: 0 };
  }
  return undefined;
}

export interface TranslateSentencesForI1Input {
  apiKey: string;
  model: string;
  sourceLang: SourceLang;
  glossLang?: NativeLang;
  targetLang: TargetLang;
  style: TranslationStyle;
  level: ProficiencyLevel;
  sentences: readonly TranslateSentenceInputItem[];
  dueHints?: readonly string[];
}

export interface ExtractAndTranslatePhrasesInput {
  apiKey: string;
  model: string;
  sourceLang: SourceLang;
  glossLang?: NativeLang;
  targetLang: TargetLang;
  level: ProficiencyLevel;
  blocks: readonly ExtractPhrasesBlockInput[];
  dueHints?: readonly string[];
}

const GeminiGenerateContentSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              text: z.string().optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
});

const TRANSLATE_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'translated'],
        properties: {
          id: { type: 'string' },
          translated: { type: 'string' },
        },
      },
    },
  },
};

const PHRASE_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['blockId', 'phrases'],
        properties: {
          blockId: { type: 'string' },
          phrases: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['matchedText', 'translated'],
              properties: {
                matchedText: { type: 'string' },
                translated: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

async function callGeminiFlashJson(
  options: {
    apiKey: string;
    model: string;
    prompt: string;
    responseJsonSchema: Record<string, unknown>;
    providerTag: string;
    missingKeyMessage: string;
    maxOutputTokens?: number;
  },
  deps: HttpDeps,
): Promise<string> {
  const validKey = options.apiKey.trim();
  if (!validKey) {
    throw new InlayError('unauthenticated', options.missingKeyMessage);
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(options.model)}:generateContent`;
  const thinkingConfig = buildThinkingConfig(options.model);

  const response = await fetchWithBoundedRetry({
    provider: options.providerTag,
    url,
    timeoutMs: GEMINI_TRANSLATE_TIMEOUT_MS,
    // Paid generation: a timed-out attempt may still be billed, so do not repeat it.
    retryOnTimeout: false,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': validKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: options.prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: options.maxOutputTokens ?? GEMINI_TRANSLATE_MAX_OUTPUT_TOKENS,
          responseMimeType: 'application/json',
          responseJsonSchema: options.responseJsonSchema,
          ...(thinkingConfig ? { thinkingConfig } : {}),
        },
      }),
    },
    ...httpDeps(deps),
  });

  let envelopeRaw: unknown;
  try {
    envelopeRaw = await response.json();
  } catch (err) {
    throw new InlayError('unavailable', 'Invalid JSON from Gemini Translate API.', {
      cause: err,
    });
  }

  const envelope = GeminiGenerateContentSchema.safeParse(envelopeRaw);
  if (!envelope.success) {
    throw new InlayError('unavailable', 'Gemini Translate response envelope failed validation.');
  }

  const textPart = envelope.data.candidates[0]?.content.parts
    .map((p) => p.text ?? '')
    .join('')
    .trim();

  if (!textPart) {
    throw new InlayError('unavailable', 'Gemini Translate returned an empty response.');
  }

  return textPart;
}

/**
 * Translates (`literal`) or simplifies (`simplify`) up to 4 selected sentences into
 * structured token arrays via Gemini `generateContent` with strict JSON Schema + Zod validation.
 */
export async function translateSentencesForI1(
  input: TranslateSentencesForI1Input,
  deps: HttpDeps = {},
): Promise<TranslatedSentenceOutput[]> {
  if (input.sentences.length === 0) {
    return [];
  }

  const boundedSentences = input.sentences.slice(0, MAX_TRANSLATE_SENTENCES_PER_CALL);
  const prompt = buildTranslatePrompt({
    sourceLang: input.sourceLang,
    ...(input.glossLang !== undefined ? { glossLang: input.glossLang } : {}),
    targetLang: input.targetLang,
    style: input.style,
    level: input.level,
    sentences: boundedSentences,
    ...(input.dueHints !== undefined ? { dueHints: input.dueHints } : {}),
  });

  const textPart = await callGeminiFlashJson(
    {
      apiKey: input.apiKey,
      model: input.model,
      prompt,
      responseJsonSchema: TRANSLATE_RESPONSE_JSON_SCHEMA,
      providerTag: 'gemini-translate',
      missingKeyMessage:
        'Gemini API key is required for Sentence i+1. Add your key in Extension Settings.',
    },
    deps,
  );

  const allowedIds = new Set(boundedSentences.map((s) => s.sentenceId));
  return parseTranslateJsonPayload(textPart, allowedIds, 'Gemini Translate');
}

const WSD_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['decisions'],
  properties: {
    decisions: {
      type: 'array',
      maxItems: MAX_WSD_SPANS_PER_CALL,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['spanId', 'status', 'confidence'],
        properties: {
          spanId: { type: 'string' },
          status: { type: 'string', enum: ['replace', 'skip'] },
          chosenSenseId: { type: 'string' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
    },
  },
};

export interface DisambiguateWithGeminiFlashInput {
  apiKey: string;
  model: string;
  sourceLang: SourceLang;
  targetLang: TargetLang;
  anchoredText: string;
  spans: readonly WsdAnchoredSpan[];
}

/**
 * Word sense decisions over Gemini Flash `generateContent`, for users whose only model is a Gemini
 * LLM (System 1 set to none, or no decision key). Same prompt and parser as every chat LLM.
 */
export async function disambiguateWithGeminiFlash(
  input: DisambiguateWithGeminiFlashInput,
  deps: HttpDeps = {},
): Promise<WsdDecisionResult[]> {
  if (input.spans.length === 0) {
    return [];
  }
  const textPart = await callGeminiFlashJson(
    {
      apiKey: input.apiKey,
      model: input.model,
      prompt: buildWsdJsonPrompt(input),
      responseJsonSchema: WSD_RESPONSE_JSON_SCHEMA,
      providerTag: 'gemini-wsd',
      missingKeyMessage:
        'A Gemini API key is required for word sense decisions. Add your key in Extension Settings.',
      maxOutputTokens: GEMINI_WSD_MAX_OUTPUT_TOKENS,
    },
    deps,
  );
  return parseWsdJsonDecisions(textPart, input.spans, 'Gemini');
}

/**
 * Extracts and translates 1–2 natural, self-contained phrases per paragraph (up to 6 blocks)
 * via Gemini Flash for Depth 2 contextual phrase immersion.
 */
export async function extractAndTranslatePhrases(
  input: ExtractAndTranslatePhrasesInput,
  deps: HttpDeps = {},
): Promise<ExtractedBlockPhrasesOutput[]> {
  if (input.blocks.length === 0) {
    return [];
  }

  const boundedBlocks = input.blocks.slice(0, MAX_PHRASE_BLOCKS_PER_CALL);
  const prompt = buildPhraseExtractionPrompt({
    sourceLang: input.sourceLang,
    ...(input.glossLang !== undefined ? { glossLang: input.glossLang } : {}),
    targetLang: input.targetLang,
    level: input.level,
    blocks: boundedBlocks,
    ...(input.dueHints !== undefined ? { dueHints: input.dueHints } : {}),
  });

  const textPart = await callGeminiFlashJson(
    {
      apiKey: input.apiKey,
      model: input.model,
      prompt,
      responseJsonSchema: PHRASE_RESPONSE_JSON_SCHEMA,
      providerTag: 'gemini-phrases',
      missingKeyMessage:
        'Gemini API key is required for Phrase immersion. Add your key in Extension Settings.',
    },
    deps,
  );

  const allowedBlockIds = new Set(boundedBlocks.map((b) => b.blockId));
  return parsePhraseExtractionJsonPayload(textPart, allowedBlockIds, 'Gemini Phrases');
}

const GeminiTranslateHealthSchema = z.object({
  ok: z.boolean(),
});

const TRANSLATE_HEALTH_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ok'],
  properties: {
    ok: { type: 'boolean' },
  },
};

/**
 * Sends a tiny bounded `generateContent` health check (`maxOutputTokens: 256`)
 * to verify a Gemini LLM key against the selected translate model.
 */
export async function testGeminiTranslateKey(
  apiKey: string,
  model: string,
  deps: HttpDeps = {},
): Promise<{ ok: boolean; latencyMs: number }> {
  const nowFn = deps.nowFn ?? Date.now;
  const startedAt = nowFn();

  const textPart = await callGeminiFlashJson(
    {
      apiKey,
      model,
      prompt: 'Reply with JSON {"ok":true}',
      responseJsonSchema: TRANSLATE_HEALTH_JSON_SCHEMA,
      providerTag: 'gemini-translate-health',
      missingKeyMessage:
        'Gemini API key is required. Add your key in Extension Settings.',
      maxOutputTokens: 256,
    },
    deps,
  );

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(textPart);
  } catch (err) {
    throw new InlayError('unavailable', 'Gemini Translate health check returned invalid JSON.', {
      cause: err,
    });
  }

  const parsed = GeminiTranslateHealthSchema.safeParse(rawJson);
  if (!parsed.success || parsed.data.ok !== true) {
    throw new InlayError('unavailable', 'Gemini Translate health check returned unexpected JSON.');
  }

  return {
    ok: true,
    latencyMs: Math.max(0, nowFn() - startedAt),
  };
}
