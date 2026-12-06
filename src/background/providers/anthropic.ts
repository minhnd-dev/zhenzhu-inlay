import { z } from 'zod';
import { InlayError } from '../../shared/errors.js';
import { BYOK_PROVIDER_PRESETS } from '../../shared/settings.js';
import {
  parseProviderBaseUrl,
  readProviderEnvelope,
  requireNonEmptyText,
  type ChatCall,
  type ChatTransport,
} from './chat-transport.js';
import { fetchWithBoundedRetry, httpDeps, type HttpDeps } from './http.js';

export const ANTHROPIC_API_VERSION = '2023-06-01';

export interface AnthropicBaseInput {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

const AnthropicMessagesResponseSchema = z.object({
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      }),
    )
    .min(1),
});

/** A chat transport for the Anthropic Messages API, called straight from the browser. */
export function createAnthropicTransport(
  input: AnthropicBaseInput,
  deps: HttpDeps = {},
): ChatTransport {
  const preset = BYOK_PROVIDER_PRESETS.anthropic;
  const label = preset.label;
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    throw new InlayError(
      'unauthenticated',
      `${label} API key is required. Add your key in Extension Settings.`,
    );
  }
  const baseUrl = parseProviderBaseUrl(
    (input.baseUrl ?? '').trim() || preset.defaultBaseUrl,
    label,
    { allowPlainHttp: false },
  );
  const model = (input.model ?? '').trim() || preset.defaultModel;

  return {
    label,
    async send(call: ChatCall): Promise<string> {
      const response = await fetchWithBoundedRetry({
        provider: `anthropic-${call.operation}`,
        url: `${baseUrl}/messages`,
        timeoutMs: call.timeoutMs,
        // Paid generation: a timed-out attempt may still be billed, so do not repeat it.
        retryOnTimeout: false,
        init: {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_API_VERSION,
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body: JSON.stringify({
            model,
            max_tokens: call.maxOutputTokens,
            temperature: call.temperature,
            messages: [{ role: 'user', content: call.prompt }],
          }),
        },
        ...httpDeps(deps),
      });
      const envelope = await readProviderEnvelope(response, AnthropicMessagesResponseSchema, label);
      const text = envelope.content
        .filter((block) => block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text ?? '')
        .join('');
      return requireNonEmptyText(text, label);
    },
  };
}
