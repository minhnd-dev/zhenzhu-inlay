export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  scope: string;
  event: string;
  requestId?: string;
  meta?: Record<string, unknown>;
}

export interface Logger {
  debug(event: string, meta?: Record<string, unknown>, requestId?: string): void;
  info(event: string, meta?: Record<string, unknown>, requestId?: string): void;
  warn(event: string, meta?: Record<string, unknown>, requestId?: string): void;
  error(event: string, meta?: Record<string, unknown>, requestId?: string): void;
}

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Keys that must NEVER appear in logs because they may contain secrets or user page content.
 */
const FORBIDDEN_KEY_NAMES = new Set([
  'apikey',
  'api_key',
  'decisionapikey',
  'decision_api_key',
  'text',
  'sentence',
  'sourcesentence',
  'source_sentence',
  'targetsentence',
  'target_sentence',
  'sourcetext',
  'source_text',
  'anchoredtext',
  'anchored_text',
  'translated',
  'token',
  'accesstoken',
  'access_token',
  'turnstiletoken',
  'turnstile_token',
  'authorization',
  'password',
  'secret',
  'gloss',
  'notes',
  'upstream_body',
  'upstreambody',
  'rawbody',
  'raw_body',
]);

const MAX_META_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LEN = 160;

function isForbiddenKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (FORBIDDEN_KEY_NAMES.has(normalized)) {
    return true;
  }
  const stripped = normalized.replaceAll('_', '');
  if (FORBIDDEN_KEY_NAMES.has(stripped)) {
    return true;
  }
  return normalized.endsWith('api_key') || stripped.endsWith('apikey');
}

function scrubSensitiveString(value: string): string {
  let out = value;
  // Redact Bearer tokens and common API keys (Google/Gemini AIza*, OpenAI/Anthropic/DeepSeek/OpenRouter sk-*)
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]');
  out = out.replace(/sk-[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]');
  if (out.length > MAX_STRING_LEN) {
    return `${out.slice(0, MAX_STRING_LEN)}…`;
  }
  return out;
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value) || typeof value === 'boolean' ? value : String(value);
  }
  if (typeof value === 'string') {
    return scrubSensitiveString(value);
  }
  if (depth >= MAX_META_DEPTH) {
    return '[TRUNCATED]';
  }
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, depth + 1));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubSensitiveString(value.message),
    };
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (isForbiddenKey(k)) {
        continue;
      }
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/**
 * Strips forbidden keys (secrets, page text, sentences, tokens) and bounds metadata depth/size.
 */
export function sanitizeLogMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) {
    return undefined;
  }
  const cleaned = sanitizeValue(meta, 0);
  if (!cleaned || typeof cleaned !== 'object' || Array.isArray(cleaned)) {
    return undefined;
  }
  const entries = Object.entries(cleaned);
  if (entries.length === 0) {
    return undefined;
  }
  return Object.fromEntries(entries);
}

export interface CreateLoggerOptions {
  minLevel?: LogLevel;
  sink?: (entry: LogEntry) => void;
}

function defaultSink(entry: LogEntry): void {
  const line = JSON.stringify(entry);
  if (entry.level === 'error') {
    console.error(line);
  } else if (entry.level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

/**
 * Creates a privacy-safe structured logger that drops forbidden fields by construction.
 */
export function createLogger(scope: string, options: CreateLoggerOptions = {}): Logger {
  const minLevel = options.minLevel ?? 'warn';
  const sink = options.sink ?? defaultSink;

  function emit(
    level: LogLevel,
    event: string,
    meta?: Record<string, unknown>,
    requestId?: string,
  ): void {
    if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[minLevel]) {
      return;
    }
    const sanitizedMeta = sanitizeLogMeta(meta);
    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level,
      scope,
      event: scrubSensitiveString(event),
      ...(requestId !== undefined ? { requestId: scrubSensitiveString(requestId) } : {}),
      ...(sanitizedMeta !== undefined ? { meta: sanitizedMeta } : {}),
    };
    sink(entry);
  }

  return {
    debug: (event, meta, requestId) => emit('debug', event, meta, requestId),
    info: (event, meta, requestId) => emit('info', event, meta, requestId),
    warn: (event, meta, requestId) => emit('warn', event, meta, requestId),
    error: (event, meta, requestId) => emit('error', event, meta, requestId),
  };
}

export const logger = createLogger('inlay', { minLevel: 'warn' });
