import { z } from 'zod';
import { InlayError } from '../../shared/errors.js';
import { BYOK_PROVIDER_PRESETS } from '../../shared/settings.js';
import type { ByokProvider } from '../../shared/types.js';
import {
  parseProviderBaseUrl,
  readProviderEnvelope,
  requireNonEmptyText,
  type ChatCall,
  type ChatTransport,
} from './chat-transport.js';
import { fetchWithBoundedRetry, httpDeps, type HttpDeps } from './http.js';

export type OpenAiCompatProvider = Extract<
  ByokProvider,
  'openrouter' | 'openai' | 'deepseek' | 'custom'
>;

export interface OpenAiCompatBaseInput {
  provider: OpenAiCompatProvider;
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

const OpenAiCompatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1),
});

/** A chat transport for any OpenAI-compatible `/chat/completions` endpoint. */
export function createOpenAiCompatTransport(
  input: OpenAiCompatBaseInput,
  deps: HttpDeps = {},
): ChatTransport {
  const preset = BYOK_PROVIDER_PRESETS[input.provider];
  const label = preset.label;
  // A custom endpoint is usually a local model server, which may need no key and plain http.
  const isCustom = input.provider === 'custom';
  const baseUrl = parseProviderBaseUrl(
    (input.baseUrl ?? '').trim() || preset.defaultBaseUrl,
    label,
    { allowPlainHttp: isCustom },
  );
  const apiKey = input.apiKey.trim();
  if (!isCustom && !apiKey) {
    throw new InlayError(
      'unauthenticated',
      `${label} API key is required. Add your key in Extension Settings.`,
    );
  }
  const model = (input.model ?? '').trim() || preset.defaultModel;

  return {
    label,
    async send(call: ChatCall): Promise<string> {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (apiKey) {
        headers.authorization = `Bearer ${apiKey}`;
      }
      // Custom servers often reject `response_format`; the output is parsed as JSON either way.
      const jsonMode = call.wantsJson && !isCustom;
      const response = await fetchWithBoundedRetry({
        provider: `${input.provider}-${call.operation}`,
        url: `${baseUrl}/chat/completions`,
        timeoutMs: call.timeoutMs,
        // Paid generation: a timed-out attempt may still be billed, so do not repeat it.
        retryOnTimeout: false,
        init: {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            temperature: call.temperature,
            max_tokens: call.maxOutputTokens,
            messages: [{ role: 'user', content: call.prompt }],
            ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
            // deepseek-flash thinks by default, which spends the output budget on reasoning and
            // adds latency; Inlay's tasks are short structured outputs.
            ...(input.provider === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
          }),
        },
        ...httpDeps(deps),
      });
      const envelope = await readProviderEnvelope(response, OpenAiCompatResponseSchema, label);
      return requireNonEmptyText(envelope.choices[0]?.message.content ?? '', label);
    },
  };
}
