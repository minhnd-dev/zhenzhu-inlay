import { describe, expect, it } from 'vitest';
import { createLogger, sanitizeLogMeta, type LogEntry } from './logger.js';

describe('privacy-safe logger', () => {
  it('drops forbidden keys (apiKey, sentence, text, token, authorization) recursively', () => {
    const entries: LogEntry[] = [];
    const log = createLogger('test', {
      minLevel: 'debug',
      sink: (entry) => entries.push(entry),
    });

    log.info(
      'viewport_processed',
      {
        apiKey: 'AIzaSecret1234567890123456',
        sentence: 'Sensitive webpage sentence',
        text: 'Raw DOM text block',
        token: 'jwt-secret-token',
        authorization: 'Bearer secret-bearer',
        nested: {
          sourceSentence: 'Do not log me',
          targetSentence: '不应该记录',
          safeCount: 4,
        },
        blockCount: 3,
        cacheHit: true,
        latencyMs: 42,
      },
      'req_123',
    );

    expect(entries).toHaveLength(1);
    const serialized = JSON.stringify(entries[0]);
    expect(serialized).not.toContain('AIzaSecret');
    expect(serialized).not.toContain('Sensitive webpage sentence');
    expect(serialized).not.toContain('Raw DOM text block');
    expect(serialized).not.toContain('jwt-secret-token');
    expect(serialized).not.toContain('secret-bearer');
    expect(serialized).not.toContain('Do not log me');
    expect(serialized).not.toContain('不应该记录');

    expect(entries[0]?.meta).toEqual({
      nested: { safeCount: 4 },
      blockCount: 3,
      cacheHit: true,
      latencyMs: 42,
    });
    expect(entries[0]?.requestId).toBe('req_123');
  });

  it('scrubs inline API keys and bearer tokens if accidentally embedded in string fields', () => {
    const cleaned = sanitizeLogMeta({
      detail: 'Auth failed with Bearer eyJhbGciOiJIUzI1NiJ9.abc and AIzaSyA12345678901234567890',
      status: 401,
    });

    expect(cleaned).toBeDefined();
    const str = JSON.stringify(cleaned);
    expect(str).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(str).not.toContain('AIzaSyA12345678901234567890');
    expect(str).toContain('Bearer [REDACTED]');
    expect(str).toContain('[REDACTED_KEY]');
  });

  it('M10: drops decisionApiKey / any *ApiKey field and scrubs sk-* keys inline', () => {
    const cleaned = sanitizeLogMeta({
      decisionApiKey: 'AIzaDecisionSecret1234567890',
      decision_api_key: 'AIzaDecisionSecretSnake123456',
      customApiKey: 'sk-custom-key-1234567890123456',
      provider_api_key: 'sk-provider-key-1234567890123456',
      detail: 'OpenAI failed with sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz and sk-or-v1-1234567890abcdef1234',
      status: 401,
    });

    expect(cleaned).toBeDefined();
    const str = JSON.stringify(cleaned);
    expect(str).not.toContain('AIzaDecisionSecret');
    expect(str).not.toContain('sk-custom-key');
    expect(str).not.toContain('sk-provider-key');
    expect(str).not.toContain('sk-proj-AbCdEf');
    expect(str).not.toContain('sk-or-v1-123456');
    expect(cleaned).toEqual({
      detail: 'OpenAI failed with [REDACTED_KEY] and [REDACTED_KEY]',
      status: 401,
    });
  });
});
