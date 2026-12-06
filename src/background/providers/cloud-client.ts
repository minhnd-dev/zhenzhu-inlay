import { z } from 'zod';
import { InlayError, type ErrorAction, type ErrorCode } from '../../shared/errors.js';
import { levelForTranslation } from '../../shared/languages.js';
import { logger } from '../../shared/logger.js';
import { CLOUD_SESSION_STORAGE_KEY, type StorageAreaLike } from '../../shared/settings.js';
import {
  NativeLangSchema,
  ProficiencyLevelSchema,
  SourceLangSchema,
  TargetLangSchema,
  TranslationStyleSchema,
  type NativeLang,
  type ProficiencyLevel,
  type SenseOption,
  type SourceLang,
  type TargetLang,
  type TranslationStyle,
} from '../../shared/types.js';
import {
  fetchWithBoundedRetry,
  httpDeps,
  parseRetryAfterMs,
  type HttpDeps,
} from './http.js';
import { MAX_SENSES_PER_SPAN, type TranslatedSentenceOutput } from './shared-prompts.js';

const CLOUD_CLIENT_TIMEOUT_MS = 15_000;
// The server gives the translation model up to 20 s, so the client waits a little longer.
const CLOUD_IMMERSE_TIMEOUT_MS = 25_000;
/** Server limits for `POST /v1/immerse` (inlay-cloud API limits). */
export const MAX_CLOUD_IMMERSE_SENTENCES = 12;
export const MAX_CLOUD_IMMERSE_SENTENCE_CHARS = 600;
const MAX_CLOUD_IMMERSE_DUE_HINTS = 10;
const MAX_CLOUD_IMMERSE_DUE_HINT_CHARS = 32;
export { CLOUD_SESSION_STORAGE_KEY };
const CLOUD_SESSION_EXPIRY_BUFFER_MS = 5 * 60 * 1000;
/** A signed-in account session this close to expiry is refreshed before use. */
export const PRO_SESSION_REFRESH_WINDOW_MS = 2 * 60 * 60 * 1000;
/**
 * A stored session with less than this left is renewed in place via `POST /v1/auth/renew`,
 * so active users never have to solve Turnstile again before the server's 90-day cap.
 */
export const CLOUD_SESSION_RENEW_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
/** Storage key holding the epoch ms before which no renewal is attempted after a failure. */
export const CLOUD_SESSION_RENEW_BLOCKED_UNTIL_KEY = 'inlay_cloud_renew_blocked_until';
/** Wait after a transient renewal failure, so a flaky server never adds a round trip per lookup. */
export const CLOUD_SESSION_RENEW_RETRY_DELAY_MS = 10 * 60 * 1000;
const MAX_CLOUD_WSD_PARAGRAPHS = 6;
const MAX_CLOUD_WSD_TOTAL_SPANS = 40;
const MAX_EXTENSION_VERSION_LENGTH = 32;

export type CloudTier = 'free' | 'paid';

export interface CloudWsdSpan {
  spanId: string;
  matchedText: string;
  senses: readonly SenseOption[];
}

export interface CloudWsdParagraph {
  paragraphId: string;
  anchoredText: string;
  spans: readonly CloudWsdSpan[];
}

export interface CallCloudWsdInput {
  cloudBaseUrl: string;
  accessToken?: string;
  storage?: StorageAreaLike;
  extensionVersion?: string;
  turnstileToken?: string;
  sourceLang: SourceLang;
  targetLang: TargetLang;
  paragraphs: readonly CloudWsdParagraph[];
}

export interface RequestAnonymousSessionInput {
  baseUrl: string;
  turnstileToken: string;
  extensionVersion: string;
  storage?: StorageAreaLike;
}

export interface EnsureCloudAccessTokenInput {
  baseUrl: string;
  storage: StorageAreaLike;
  extensionVersion: string;
  forceRefresh?: boolean;
  turnstileToken?: string;
}

export interface CloudWsdDecision {
  spanId: string;
  status: 'replace' | 'skip';
  chosenSenseId?: string;
  confidence: number;
  cacheHit: boolean;
}

export interface CloudWsdQuota {
  wsdRemaining: number;
  wsdLimit: number;
  resetsAt: string;
}

export interface CloudWsdResult {
  decisions: CloudWsdDecision[];
  quota: CloudWsdQuota;
}

export interface VerifyCloudWithTurnstileInput {
  baseUrl: string;
  turnstileToken: string;
  extensionVersion: string;
  storage?: StorageAreaLike;
}

/**
 * Clamps an extension manifest version string safely to `MAX_EXTENSION_VERSION_LENGTH` (32 chars).
 */
export function clampExtensionVersion(version: string | undefined): string {
  const trimmed = (version ?? '').trim();
  if (!trimmed) {
    return '0.1.0';
  }
  return trimmed.slice(0, MAX_EXTENSION_VERSION_LENGTH);
}

const TimestampSchema = z
  .string()
  .min(1)
  .refine((val) => Number.isFinite(Date.parse(val)), {
    message: 'Invalid ISO-8601/RFC3339 timestamp',
  });

const CloudTierSchema = z.enum(['free', 'paid']);

const CloudErrorCodeSchema = z.enum([
  'invalid_request',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'unavailable',
  'internal',
]);

const CloudErrorEnvelopeSchema = z.object({
  error: z.object({
    code: CloudErrorCodeSchema,
    message: z.string().min(1).max(500),
    retryable: z.boolean().optional(),
    fields: z
      .array(
        z.object({
          field: z.string(),
          reason: z.string(),
        }),
      )
      .optional(),
    request_id: z.string().optional(),
  }),
});

const CloudAnonymousAuthRequestSchema = z.object({
  turnstile_token: z.string().max(4096),
  extension_version: z.string().trim().min(1).max(MAX_EXTENSION_VERSION_LENGTH),
});

const CloudAnonymousAuthResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_at: TimestampSchema,
  tier: CloudTierSchema,
  daily_wsd_limit: z.number().int().nonnegative(),
});

export const CloudSessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: TimestampSchema,
  tier: CloudTierSchema,
  email: z.string().email().optional(),
  dailyWsdLimit: z.number().int().nonnegative(),
  dailyImmerseLimit: z.number().int().nonnegative().optional(),
  trialImmerseRemaining: z.number().int().nonnegative().optional(),
  trialImmerseLimit: z.number().int().nonnegative().optional(),
  subscriptionStatus: z.string().optional(),
  currentPeriodEnd: TimestampSchema.optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
});

export type CloudSession = z.infer<typeof CloudSessionSchema>;

const ProSubscriptionWireSchema = z.object({
  status: z.string().min(1),
  current_period_end: TimestampSchema,
  cancel_at_period_end: z.boolean(),
});

const ProAuthResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_at: TimestampSchema,
  tier: CloudTierSchema,
  email: z.string().email(),
  daily_wsd_limit: z.number().int().nonnegative(),
  daily_immerse_limit: z.number().int().nonnegative(),
  trial_immerse_remaining: z.number().int().nonnegative().optional(),
  trial_immerse_limit: z.number().int().nonnegative().optional(),
  subscription: ProSubscriptionWireSchema.optional(),
});

const ProMagicStartResponseSchema = z.object({
  sent: z.boolean(),
  expires_in_seconds: z.number().int().positive(),
  dev_code: z.string().optional(),
});

const ProCheckoutResponseSchema = z.object({
  checkout_id: z.string().min(1),
  checkout_url: z.string().url(),
});

const ProPortalResponseSchema = z.object({
  portal_url: z.string().url(),
});

const ProAccountResponseSchema = z.object({
  user_id: z.string().min(1),
  email: z.string().optional(),
  tier: CloudTierSchema,
  has_billing_portal: z.boolean(),
  subscription: ProSubscriptionWireSchema.optional(),
  quota: z.object({
    wsd_remaining: z.number().int().nonnegative(),
    wsd_limit: z.number().int().nonnegative(),
    immerse_remaining: z.number().int().nonnegative(),
    immerse_limit: z.number().int().nonnegative(),
    resets_at: TimestampSchema,
    trial_immerse_remaining: z.number().int().nonnegative().optional(),
    trial_immerse_limit: z.number().int().nonnegative().optional(),
  }),
});

export type ProAccountResponse = z.infer<typeof ProAccountResponseSchema>;

export const CloudWsdRequestSchema = z
  .object({
    source_lang: SourceLangSchema,
    target_lang: TargetLangSchema,
    paragraphs: z
      .array(
        z.object({
          paragraph_id: z.string().min(1).max(128),
          anchored_text: z.string().min(1).max(4000),
          spans: z
            .array(
              z.object({
                span_id: z.string().min(1).max(128),
                matched_text: z.string().min(1).max(256),
                senses: z
                  .array(
                    z.object({
                      id: z.string().min(1).max(128),
                      description_en: z.string().min(1).max(512),
                      is_match: z.boolean(),
                    }),
                  )
                  .min(1)
                  .max(8),
              }),
            )
            .min(1)
            .max(MAX_CLOUD_WSD_TOTAL_SPANS),
        }),
      )
      .min(1)
      .max(MAX_CLOUD_WSD_PARAGRAPHS),
  })
  .refine(
    (req) =>
      req.paragraphs.reduce((sum, p) => sum + p.spans.length, 0) <= MAX_CLOUD_WSD_TOTAL_SPANS,
    {
      message: `Total spans across all paragraphs must be at most ${MAX_CLOUD_WSD_TOTAL_SPANS}.`,
    },
  );

const CloudWsdResponseSchema = z.object({
  decisions: z.array(
    z.object({
      span_id: z.string().min(1),
      status: z.enum(['replace', 'skip']),
      chosen_sense_id: z.string().optional(),
      confidence: z.number().finite().min(0).max(1),
      cache_hit: z.boolean(),
    }),
  ),
  quota: z.object({
    wsd_remaining: z.number().int().nonnegative(),
    wsd_limit: z.number().int().nonnegative(),
    resets_at: TimestampSchema,
  }),
});

const CloudQuotaResponseSchema = z.object({
  tier: CloudTierSchema,
  wsd_remaining: z.number().int().nonnegative(),
  wsd_limit: z.number().int().nonnegative(),
  credits: z.number().int().nonnegative(),
  resets_at: TimestampSchema,
});

const CloudHealthResponseSchema = z.object({
  status: z.literal('ready'),
});

export type CloudQuotaResponse = z.infer<typeof CloudQuotaResponseSchema>;
export type CloudHealthResponse = z.infer<typeof CloudHealthResponseSchema>;

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

async function parseAndThrowCloudError(
  response: Response,
  nowMs: number,
  fallbackForbiddenMessage: string = 'Permission denied by Inlay Cloud.',
  actionOn403?: ErrorAction,
): Promise<never> {
  const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'), nowMs);
  let parsedBody: unknown;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  const envelope = CloudErrorEnvelopeSchema.safeParse(parsedBody);
  if (envelope.success) {
    const err = envelope.data.error;
    const code: ErrorCode = err.code;
    throw new InlayError(code, err.message, {
      httpStatus: response.status,
      ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      ...(err.fields !== undefined ? { fields: err.fields } : {}),
      ...(err.request_id !== undefined ? { requestId: err.request_id } : {}),
      ...(code === 'forbidden' && actionOn403 !== undefined ? { action: actionOn403 } : {}),
    });
  }

  if (response.status === 429) {
    throw new InlayError(
      'rate_limited',
      'Daily free limit reached. Switch to your own free Gemini key anytime.',
      {
        httpStatus: 429,
        retryable: true,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      },
    );
  }

  if (response.status === 403) {
    throw new InlayError('forbidden', fallbackForbiddenMessage, {
      httpStatus: 403,
      retryable: false,
      ...(actionOn403 !== undefined ? { action: actionOn403 } : {}),
    });
  }

  throw new InlayError(
    response.status === 401
      ? 'unauthenticated'
      : response.status === 400
        ? 'invalid_request'
        : response.status === 404
          ? 'not_found'
          : 'unavailable',
    'Cloud service returned an error — your local data is safe.',
    { httpStatus: response.status },
  );
}

/**
 * Reads a JSON body, turning a malformed or truncated body into a structured, retryable error
 * instead of a raw `SyntaxError` reaching the UI.
 */
async function readCloudJson(response: Response, what: string): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch (cause) {
    throw new InlayError(
      'unavailable',
      `Cloud ${what} response was not valid JSON — your local data is safe.`,
      { retryable: true, cause },
    );
  }
}

/** Reads and validates a cloud response body; anything off-schema becomes a retryable error. */
async function readCloudResponse<T>(
  response: Response,
  schema: z.ZodType<T>,
  what: string,
  invalidMessage = `Cloud ${what} response failed schema validation.`,
): Promise<T> {
  const parsed = schema.safeParse(await readCloudJson(response, what));
  if (!parsed.success) {
    throw new InlayError('unavailable', invalidMessage);
  }
  return parsed.data;
}

function toCloudSession(auth: z.infer<typeof CloudAnonymousAuthResponseSchema>): CloudSession {
  return {
    accessToken: auth.access_token,
    expiresAt: auth.expires_at,
    tier: auth.tier,
    dailyWsdLimit: auth.daily_wsd_limit,
  };
}

/** The stored cloud session (anonymous or account); undefined when there is none or it is unreadable. */
export async function readStoredCloudSession(
  storage: StorageAreaLike | undefined,
): Promise<CloudSession | undefined> {
  if (!storage) return undefined;
  const stored = await storage.get(CLOUD_SESSION_STORAGE_KEY);
  const parsed = CloudSessionSchema.safeParse(stored[CLOUD_SESSION_STORAGE_KEY]);
  return parsed.success ? parsed.data : undefined;
}

async function clearStoredCloudSession(storage: StorageAreaLike | undefined): Promise<void> {
  if (!storage) return;
  if (typeof storage.remove === 'function') {
    await storage.remove(CLOUD_SESSION_STORAGE_KEY);
  } else {
    await storage.set({ [CLOUD_SESSION_STORAGE_KEY]: null });
  }
}

/**
 * Stores `next` (or clears the session when `next` is undefined) only while storage still holds the
 * session that `expectedRefreshToken` belongs to. A sign-out or a new sign-in that finished while a
 * refresh was on the wire must win over the refresh's late answer.
 */
const sessionUpdates = new WeakMap<StorageAreaLike, Promise<void>>();

export async function replaceStoredSessionIf(
  storage: StorageAreaLike | undefined,
  expectedRefreshToken: string,
  next: CloudSession | undefined | ((current: CloudSession) => CloudSession),
): Promise<void> {
  if (!storage) return;
  const update = async (): Promise<void> => {
    const current = await readStoredCloudSession(storage);
    if (current?.refreshToken !== expectedRefreshToken) return;
    const replacement = typeof next === 'function' ? next(current) : next;
    if (replacement === current) return;
    if (replacement) {
      await storage.set({ [CLOUD_SESSION_STORAGE_KEY]: replacement });
    } else {
      await clearStoredCloudSession(storage);
    }
  };
  const previous = sessionUpdates.get(storage);
  const pending = previous ? previous.then(update, update) : update();
  sessionUpdates.set(storage, pending);
  try {
    await pending;
  } finally {
    if (sessionUpdates.get(storage) === pending) sessionUpdates.delete(storage);
  }
}

/**
 * Mints a new anonymous Managed Free JWT session via `POST /v1/auth/anonymous`.
 * Optionally persists the validated session in `storage` under `CLOUD_SESSION_STORAGE_KEY`
 * (never logged and never exported in user backups).
 */
export async function requestAnonymousSession(
  input: RequestAnonymousSessionInput,
  deps: HttpDeps = {},
): Promise<CloudSession> {
  const reqBody = CloudAnonymousAuthRequestSchema.safeParse({
    turnstile_token: input.turnstileToken,
    extension_version: input.extensionVersion,
  });
  if (!reqBody.success) {
    throw new InlayError('invalid_request', 'Invalid anonymous auth request payload.');
  }

  const nowFn = deps.nowFn ?? Date.now;
  const url = `${normalizeBaseUrl(input.baseUrl)}/v1/auth/anonymous`;

  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-auth',
    url,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    // Consumes a single-use Turnstile token or a daily lookup slot; never repeat after a timeout.
    retryOnTimeout: false,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(reqBody.data),
    },
    onNonOkResponse: (res) =>
      parseAndThrowCloudError(
        res,
        nowFn(),
        'Turnstile verification is required for Managed Free Cloud. Switch to BYOK or provide a valid Turnstile token.',
        'verify_human',
      ),
    ...httpDeps(deps),
  });

  const session = toCloudSession(
    await readCloudResponse(response, CloudAnonymousAuthResponseSchema, 'anonymous auth'),
  );

  if (input.storage) {
    await input.storage.set({ [CLOUD_SESSION_STORAGE_KEY]: session });
  }

  return session;
}

/**
 * Best-effort renewal: the stored token is still valid for at least the expiry buffer, so any
 * failure keeps using it. Failures back off (10 minutes when transient; until expiry when the
 * server refuses, e.g. the 90-day cap) so lookups don't each pay for a doomed renewal.
 */
async function renewOrKeepSession(
  input: EnsureCloudAccessTokenInput,
  current: CloudSession,
  expiresAtMs: number,
  deps: HttpDeps,
): Promise<string> {
  const nowFn = deps.nowFn ?? Date.now;
  const blocked = await input.storage.get(CLOUD_SESSION_RENEW_BLOCKED_UNTIL_KEY);
  const blockedUntil = z.number().safeParse(blocked[CLOUD_SESSION_RENEW_BLOCKED_UNTIL_KEY]);
  if (blockedUntil.success && nowFn() < blockedUntil.data) {
    return current.accessToken;
  }

  try {
    const renewed = await renewCloudSession(
      { baseUrl: input.baseUrl, accessToken: current.accessToken, storage: input.storage },
      deps,
    );
    return renewed.accessToken;
  } catch (err) {
    const code: ErrorCode = err instanceof InlayError ? err.code : 'internal';
    // Only an explicit refusal of this token stops renewal until it expires. Anything else,
    // including a 400 (a client/server version mismatch an extension update can fix), retries
    // after a short delay; the current token stays in use either way.
    const refused = code === 'unauthenticated' || code === 'forbidden';
    const retryAt = refused ? expiresAtMs : nowFn() + CLOUD_SESSION_RENEW_RETRY_DELAY_MS;
    logger.warn('cloud.session_renew_failed', { code, refused });
    await input.storage.set({ [CLOUD_SESSION_RENEW_BLOCKED_UNTIL_KEY]: retryAt });
    return current.accessToken;
  }
}

export interface RenewCloudSessionInput {
  baseUrl: string;
  accessToken: string;
  storage: StorageAreaLike;
}

/**
 * Extends a still-valid anonymous session via `POST /v1/auth/renew` (same subject, no new
 * Turnstile solve) and persists the result. The server refuses once the session reaches its
 * 90-day cap, after which the user verifies again.
 */
async function renewCloudSession(
  input: RenewCloudSessionInput,
  deps: HttpDeps = {},
): Promise<CloudSession> {
  const nowFn = deps.nowFn ?? Date.now;
  const url = `${normalizeBaseUrl(input.baseUrl)}/v1/auth/renew`;

  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-renew',
    url,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    // Renewal only re-signs the same subject; the caller falls back to the current token, so
    // a timeout is not worth repeating.
    retryOnTimeout: false,
    init: {
      method: 'POST',
      headers: { authorization: `Bearer ${input.accessToken}` },
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });

  const session = toCloudSession(
    await readCloudResponse(response, CloudAnonymousAuthResponseSchema, 'session renewal'),
  );
  await input.storage.set({ [CLOUD_SESSION_STORAGE_KEY]: session });
  return session;
}

/**
 * The access token for Inlay Cloud calls. A signed-in account session is used and refreshed in
 * place (see `resolveAccountSession`); without one, the stored anonymous session is used,
 * renewed near expiry, or replaced by a new one. `forceRefresh` means the server just refused the
 * current token.
 */
export async function ensureCloudAccessToken(
  input: EnsureCloudAccessTokenInput,
  deps: HttpDeps = {},
): Promise<string> {
  const stored = await readStoredCloudSession(input.storage);
  if (stored?.refreshToken) {
    const account = await resolveAccountSession(input, deps);
    if (account) {
      return account.accessToken;
    }
    // The server ended the account session and it has been cleared; Word mode carries on anonymously.
  } else if (stored && !input.forceRefresh) {
    const anonymousToken = await reuseAnonymousSession(input, stored, deps);
    if (anonymousToken !== undefined) {
      return anonymousToken;
    }
  }
  const session = await requestAnonymousSession(
    {
      baseUrl: input.baseUrl,
      turnstileToken: input.turnstileToken ?? '',
      extensionVersion: input.extensionVersion,
      storage: input.storage,
    },
    deps,
  );
  return session.accessToken;
}

export interface ResolveAccountSessionInput {
  baseUrl: string;
  storage?: StorageAreaLike | undefined;
  /** The server just refused the current access token, so refresh even if it looks fresh. */
  forceRefresh?: boolean;
}

/**
 * The signed-in account session, refreshed first when `forceRefresh` asks or it is within
 * `PRO_SESSION_REFRESH_WINDOW_MS` of expiry. Undefined when no account is signed in, including
 * when the server refuses the refresh token (signed out elsewhere, deleted or reused): the stored
 * session has then been cleared. A refresh that fails for another reason keeps the current
 * session while its token still works, and otherwise throws that (usually retryable) error.
 */
export async function resolveAccountSession(
  input: ResolveAccountSessionInput,
  deps: HttpDeps = {},
): Promise<CloudSession | undefined> {
  const session = await readStoredCloudSession(input.storage);
  if (!session?.refreshToken) {
    return undefined;
  }
  const nowFn = deps.nowFn ?? Date.now;
  const remainingMs = Date.parse(session.expiresAt) - nowFn();
  if (!input.forceRefresh && remainingMs > PRO_SESSION_REFRESH_WINDOW_MS) {
    return session;
  }
  try {
    return await refreshProSession(
      { baseUrl: input.baseUrl, refreshToken: session.refreshToken, storage: input.storage },
      deps,
    );
  } catch (err) {
    if (err instanceof InlayError && err.code === 'unauthenticated') {
      return undefined;
    }
    if (!input.forceRefresh && remainingMs > CLOUD_SESSION_EXPIRY_BUFFER_MS) {
      return session;
    }
    throw err;
  }
}

/** The stored anonymous session's token while it stays valid, renewed near expiry; undefined once it has expired. */
async function reuseAnonymousSession(
  input: EnsureCloudAccessTokenInput,
  session: CloudSession,
  deps: HttpDeps,
): Promise<string | undefined> {
  const nowFn = deps.nowFn ?? Date.now;
  const expiresAtMs = Date.parse(session.expiresAt);
  const remainingMs = expiresAtMs - nowFn();
  if (remainingMs <= CLOUD_SESSION_EXPIRY_BUFFER_MS) {
    return undefined;
  }
  if (remainingMs > CLOUD_SESSION_RENEW_WINDOW_MS) {
    return session.accessToken;
  }
  return renewOrKeepSession(input, session, expiresAtMs, deps);
}

function chunkCloudWsdParagraphs(
  paragraphs: readonly CloudWsdParagraph[],
): CloudWsdParagraph[][] {
  if (paragraphs.length === 0) {
    return [[]];
  }

  const normalizedPieces: CloudWsdParagraph[] = [];
  for (const p of paragraphs) {
    if (p.spans.length <= MAX_CLOUD_WSD_TOTAL_SPANS) {
      normalizedPieces.push(p);
      continue;
    }
    for (let i = 0; i < p.spans.length; i += MAX_CLOUD_WSD_TOTAL_SPANS) {
      normalizedPieces.push({
        paragraphId: p.paragraphId,
        anchoredText: p.anchoredText,
        spans: p.spans.slice(i, i + MAX_CLOUD_WSD_TOTAL_SPANS),
      });
    }
  }

  const chunks: CloudWsdParagraph[][] = [];
  let currentChunk: CloudWsdParagraph[] = [];
  let currentSpanCount = 0;

  for (const piece of normalizedPieces) {
    const pieceSpanCount = piece.spans.length;
    if (
      currentChunk.length > 0 &&
      (currentChunk.length >= MAX_CLOUD_WSD_PARAGRAPHS ||
        currentSpanCount + pieceSpanCount > MAX_CLOUD_WSD_TOTAL_SPANS)
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentSpanCount = 0;
    }
    currentChunk.push(piece);
    currentSpanCount += pieceSpanCount;
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks;
}

/**
 * Calls `POST /v1/wsd` on `inlay-cloud` with explicit 15s timeout, Zod parsing,
 * automatic chunking into <= 40 total spans & <= 6 paragraphs per request,
 * standard `{"error":...}` + `Retry-After` handling, and at most one session refresh when the
 * server responds with `401 unauthenticated` (the account session is refreshed; an anonymous one
 * is replaced).
 */
export async function callCloudWsd(
  input: CallCloudWsdInput,
  deps: HttpDeps = {},
): Promise<CloudWsdResult> {
  const extensionVersion = clampExtensionVersion(input.extensionVersion);

  const chunks = chunkCloudWsdParagraphs(input.paragraphs);
  const validatedChunkBodies: string[] = [];
  for (const chunk of chunks) {
    const wireRequest = CloudWsdRequestSchema.safeParse({
      source_lang: input.sourceLang,
      target_lang: input.targetLang,
      paragraphs: chunk.map((p) => ({
        paragraph_id: p.paragraphId,
        anchored_text: p.anchoredText,
        spans: p.spans.map((s) => ({
          span_id: s.spanId,
          matched_text: s.matchedText,
          senses: s.senses.slice(0, MAX_SENSES_PER_SPAN).map((sense) => ({
            id: sense.id,
            description_en: sense.descriptionEn,
            is_match: sense.isMatch,
          })),
        })),
      })),
    });
    if (!wireRequest.success) {
      throw new InlayError('invalid_request', 'Invalid Cloud WSD request payload.');
    }
    validatedChunkBodies.push(JSON.stringify(wireRequest.data));
  }

  let activeToken = input.accessToken?.trim() ?? '';
  if (!activeToken) {
    if (input.storage) {
      activeToken = await ensureCloudAccessToken(
        {
          baseUrl: input.cloudBaseUrl,
          storage: input.storage,
          extensionVersion,
          ...(input.turnstileToken !== undefined ? { turnstileToken: input.turnstileToken } : {}),
        },
        deps,
      );
    } else {
      throw new InlayError(
        'unauthenticated',
        'Managed Free session is not initialized. Switch to BYOK or reconnect.',
      );
    }
  }

  const nowFn = deps.nowFn ?? Date.now;
  const url = `${normalizeBaseUrl(input.cloudBaseUrl)}/v1/wsd`;

  const sendWsdRequest = async (bearerToken: string, bodyJson: string): Promise<Response> =>
    fetchWithBoundedRetry({
      provider: 'inlay-cloud-wsd',
      url,
      timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
      // Consumes a single-use Turnstile token or a daily lookup slot; never repeat after a timeout.
      retryOnTimeout: false,
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${bearerToken}`,
        },
        body: bodyJson,
      },
      onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
      ...httpDeps(deps),
    });

  const mergedDecisions: CloudWsdDecision[] = [];
  let latestQuota: CloudWsdQuota | undefined;
  let hasRefreshedSession = false;

  for (const bodyJson of validatedChunkBodies) {
    let response: Response;
    try {
      response = await sendWsdRequest(activeToken, bodyJson);
    } catch (err) {
      if (
        err instanceof InlayError &&
        err.code === 'unauthenticated' &&
        input.storage &&
        !hasRefreshedSession
      ) {
        hasRefreshedSession = true;
        activeToken = await ensureCloudAccessToken(
          {
            baseUrl: input.cloudBaseUrl,
            storage: input.storage,
            extensionVersion,
            forceRefresh: true,
            ...(input.turnstileToken !== undefined ? { turnstileToken: input.turnstileToken } : {}),
          },
          deps,
        );
        response = await sendWsdRequest(activeToken, bodyJson);
      } else {
        throw err;
      }
    }

    const wsd = await readCloudResponse(response, CloudWsdResponseSchema, 'WSD');

    for (const d of wsd.decisions) {
      mergedDecisions.push({
        spanId: d.span_id,
        status: d.status,
        ...(d.chosen_sense_id ? { chosenSenseId: d.chosen_sense_id } : {}),
        confidence: d.confidence,
        cacheHit: d.cache_hit,
      });
    }

    latestQuota = {
      wsdRemaining: wsd.quota.wsd_remaining,
      wsdLimit: wsd.quota.wsd_limit,
      resetsAt: wsd.quota.resets_at,
    };
  }

  if (!latestQuota) {
    throw new InlayError('invalid_request', 'Invalid Cloud WSD request payload.');
  }

  return {
    decisions: mergedDecisions,
    quota: latestQuota,
  };
}

/**
 * Verifies `inlay-cloud` readiness (`/readyz`) and mints/persists an anonymous 7-day JWT
 * via `POST /v1/auth/anonymous` using a human-solved Turnstile token (or empty token
 * when the local server permits `ALLOW_DEV_ANONYMOUS_BYPASS=true`).
 */
export async function verifyCloudWithTurnstile(
  input: VerifyCloudWithTurnstileInput,
  deps: HttpDeps = {},
): Promise<{ health: { ok: boolean; latencyMs: number }; session: CloudSession }> {
  const nowFn = deps.nowFn ?? Date.now;
  const startedAt = nowFn();
  const health = await testCloudHealth(input.baseUrl, deps);
  const session = await requestAnonymousSession(
    {
      baseUrl: input.baseUrl,
      turnstileToken: input.turnstileToken,
      extensionVersion: clampExtensionVersion(input.extensionVersion),
      ...(input.storage !== undefined ? { storage: input.storage } : {}),
    },
    deps,
  );
  return {
    health: {
      ok: health.ok,
      latencyMs: Math.max(health.latencyMs, nowFn() - startedAt),
    },
    session,
  };
}

/**
 * Fetches remaining daily quota for the Managed Free Tier session.
 */
export async function fetchCloudQuota(
  cloudBaseUrl: string,
  accessToken: string,
  deps: HttpDeps = {},
): Promise<CloudQuotaResponse> {
  const token = accessToken.trim();
  if (!token) {
    throw new InlayError('unauthenticated', 'Managed Free access token is missing.');
  }

  const nowFn = deps.nowFn ?? Date.now;
  const url = `${normalizeBaseUrl(cloudBaseUrl)}/v1/me/quota`;

  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-quota',
    url,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    // Read-only GET; safe to repeat after a timeout.
    retryOnTimeout: true,
    init: {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });

  return readCloudResponse(response, CloudQuotaResponseSchema, 'quota');
}

/**
 * Tests `inlay-cloud` `/readyz` endpoint availability and latency.
 */
export async function testCloudHealth(
  cloudBaseUrl: string,
  deps: HttpDeps = {},
): Promise<{ ok: boolean; latencyMs: number }> {
  const nowFn = deps.nowFn ?? Date.now;
  const startedAt = nowFn();
  const url = `${normalizeBaseUrl(cloudBaseUrl)}/readyz`;

  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-health',
    url,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    // Read-only GET; safe to repeat after a timeout.
    retryOnTimeout: true,
    init: { method: 'GET' },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });

  await readCloudResponse(response, CloudHealthResponseSchema, 'readiness', 'Cloud readiness check did not report ready.');

  return {
    ok: true,
    latencyMs: Math.max(0, nowFn() - startedAt),
  };
}

/** Counts Unicode code points, matching the server's rune limits. */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

const CloudImmerseRequestSchema = z
  .object({
    source_lang: SourceLangSchema,
    target_lang: TargetLangSchema,
    gloss_lang: NativeLangSchema,
    style: TranslationStyleSchema,
    // The server's level list has no `beginner`; levelForTranslation maps it to the first band.
    level: ProficiencyLevelSchema.exclude(['beginner']),
    due_hints: z
      .array(z.string().refine((h) => codePointLength(h) <= MAX_CLOUD_IMMERSE_DUE_HINT_CHARS))
      .max(MAX_CLOUD_IMMERSE_DUE_HINTS),
    sentences: z
      .array(
        z.object({
          id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
          text: z
            .string()
            .refine(
              (t) => t.trim().length > 0 && codePointLength(t) <= MAX_CLOUD_IMMERSE_SENTENCE_CHARS,
            ),
        }),
      )
      .min(1)
      .max(MAX_CLOUD_IMMERSE_SENTENCES)
      .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
  })
  .strict();

const CloudImmerseTokenSchema = z
  .object({
    surface: z.string().min(1).max(128),
    lemma: z.string().min(1).max(128),
    reading: z.string().max(256),
    gloss: z.string().max(256),
  })
  .strict();

const CloudImmerseResponseSchema = z.object({
  results: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        translated: z.string().min(1).max(1000),
        tokens: z.array(CloudImmerseTokenSchema).max(120).optional().default([]),
      }),
    )
    .max(MAX_CLOUD_IMMERSE_SENTENCES),
  quota: z.object({
    immerse_remaining: z.number().int().nonnegative(),
    immerse_limit: z.number().int().nonnegative(),
    resets_at: TimestampSchema,
    is_trial: z.boolean().optional(),
  }),
});

export interface CallCloudImmerseInput {
  cloudBaseUrl: string;
  accessToken: string;
  sourceLang: SourceLang;
  targetLang: TargetLang;
  glossLang: NativeLang;
  style: TranslationStyle;
  level: ProficiencyLevel;
  dueHints: readonly string[];
  sentences: ReadonlyArray<{ sentenceId: string; text: string }>;
}

export interface CloudImmerseQuota {
  immerseRemaining: number;
  immerseLimit: number;
  resetsAt: string;
  isTrial?: boolean;
}

export interface CloudImmerseResult {
  results: TranslatedSentenceOutput[];
  quota: CloudImmerseQuota;
}

function toProCloudSession(auth: z.infer<typeof ProAuthResponseSchema>): CloudSession {
  return {
    accessToken: auth.access_token,
    refreshToken: auth.refresh_token,
    expiresAt: auth.expires_at,
    tier: auth.tier,
    email: auth.email,
    dailyWsdLimit: auth.daily_wsd_limit,
    dailyImmerseLimit: auth.daily_immerse_limit,
    ...(auth.trial_immerse_remaining !== undefined
      ? { trialImmerseRemaining: auth.trial_immerse_remaining }
      : {}),
    ...(auth.trial_immerse_limit !== undefined ? { trialImmerseLimit: auth.trial_immerse_limit } : {}),
    ...(auth.subscription
      ? {
          subscriptionStatus: auth.subscription.status,
          currentPeriodEnd: auth.subscription.current_period_end,
          cancelAtPeriodEnd: auth.subscription.cancel_at_period_end,
        }
      : {}),
  };
}

/** Sends a 6-digit OTP verification email via `POST /v1/auth/magic/start`. */
export async function startProMagicLogin(
  input: { baseUrl: string; email: string },
  deps: HttpDeps = {},
): Promise<{ sent: boolean; expiresInSeconds: number; devCode?: string }> {
  const nowFn = deps.nowFn ?? Date.now;
  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-magic-start',
    url: `${normalizeBaseUrl(input.baseUrl)}/v1/auth/magic/start`,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    retryOnTimeout: false,
    maxAttempts: 1,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: input.email.trim() }),
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });
  const body = await readCloudResponse(response, ProMagicStartResponseSchema, 'magic login start');
  return {
    sent: body.sent,
    expiresInSeconds: body.expires_in_seconds,
    ...(body.dev_code ? { devCode: body.dev_code } : {}),
  };
}

/** Verifies an email OTP via `POST /v1/auth/magic/verify` and persists the Pro session. */
export async function verifyProMagicLogin(
  input: {
    baseUrl: string;
    email: string;
    code: string;
    deviceLabel?: string;
    storage?: StorageAreaLike;
  },
  deps: HttpDeps = {},
): Promise<CloudSession> {
  const nowFn = deps.nowFn ?? Date.now;
  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-magic-verify',
    url: `${normalizeBaseUrl(input.baseUrl)}/v1/auth/magic/verify`,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    retryOnTimeout: false,
    maxAttempts: 1,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: input.email.trim(),
        code: input.code.trim(),
        ...(input.deviceLabel ? { device_label: input.deviceLabel } : {}),
      }),
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });
  const session = toProCloudSession(
    await readCloudResponse(response, ProAuthResponseSchema, 'magic login verify'),
  );
  if (input.storage) {
    await input.storage.set({ [CLOUD_SESSION_STORAGE_KEY]: session });
  }
  return session;
}

/**
 * Refreshes made with the same refresh token share one request. The server rotates the token on
 * use and treats a second use of the old one as a leaked copy, ending the session, so two lookups
 * that both find the access token near expiry must not each send it. Module state is deliberate:
 * the service worker is one instance, and every caller in it must see the same in-flight request.
 */
const proRefreshesInFlight = new Map<string, Promise<CloudSession>>();

/**
 * Rotates the account session's refresh token via `POST /v1/auth/refresh` and stores the new
 * session. When the server refuses the token, the stored session is cleared: the user signs in again.
 */
export function refreshProSession(
  input: { baseUrl: string; refreshToken: string; storage?: StorageAreaLike | undefined },
  deps: HttpDeps = {},
): Promise<CloudSession> {
  const refreshToken = input.refreshToken.trim();
  const inFlight = proRefreshesInFlight.get(refreshToken);
  if (inFlight) {
    return inFlight;
  }
  const rotation = rotateProSession({ ...input, refreshToken }, deps).finally(() => {
    proRefreshesInFlight.delete(refreshToken);
  });
  proRefreshesInFlight.set(refreshToken, rotation);
  return rotation;
}

async function rotateProSession(
  input: { baseUrl: string; refreshToken: string; storage?: StorageAreaLike | undefined },
  deps: HttpDeps,
): Promise<CloudSession> {
  const nowFn = deps.nowFn ?? Date.now;
  try {
    const response = await fetchWithBoundedRetry({
      provider: 'inlay-cloud-pro-refresh',
      url: `${normalizeBaseUrl(input.baseUrl)}/v1/auth/refresh`,
      timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
      // A lost answer may hide a finished rotation; resending the old token would end the session.
      retryOnTimeout: false,
      maxAttempts: 1,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refresh_token: input.refreshToken }),
      },
      onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
      ...httpDeps(deps),
    });
    const session = toProCloudSession(
      await readCloudResponse(response, ProAuthResponseSchema, 'session refresh'),
    );
    await replaceStoredSessionIf(input.storage, input.refreshToken, session);
    return session;
  } catch (err) {
    if (err instanceof InlayError && err.code === 'unauthenticated') {
      await replaceStoredSessionIf(input.storage, input.refreshToken, undefined);
    }
    throw err;
  }
}

/** Starts a Polar Checkout for the signed-in account via `POST /v1/billing/checkout`. */
export async function startProCheckout(
  input: { baseUrl: string; plan: 'monthly' | 'annual'; accessToken: string },
  deps: HttpDeps = {},
): Promise<{ checkoutId: string; checkoutUrl: string }> {
  const nowFn = deps.nowFn ?? Date.now;
  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-checkout',
    url: `${normalizeBaseUrl(input.baseUrl)}/v1/billing/checkout`,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    retryOnTimeout: false,
    maxAttempts: 1,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${input.accessToken}`,
      },
      body: JSON.stringify({ plan: input.plan }),
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });
  const body = await readCloudResponse(response, ProCheckoutResponseSchema, 'billing checkout');
  return { checkoutId: body.checkout_id, checkoutUrl: body.checkout_url };
}

/** Requests a short-lived Polar Customer Portal URL via `POST /v1/billing/portal`. */
export async function createProBillingPortal(
  input: { baseUrl: string; accessToken: string },
  deps: HttpDeps = {},
): Promise<{ portalUrl: string }> {
  const nowFn = deps.nowFn ?? Date.now;
  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-portal',
    url: `${normalizeBaseUrl(input.baseUrl)}/v1/billing/portal`,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    retryOnTimeout: true,
    init: {
      method: 'POST',
      headers: { authorization: `Bearer ${input.accessToken}` },
      body: JSON.stringify({}),
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });
  const body = await readCloudResponse(response, ProPortalResponseSchema, 'billing portal');
  return { portalUrl: body.portal_url };
}

/** Reads the authenticated user's account, subscription, and quota snapshot via `GET /v1/me/account`. */
export async function fetchProAccount(
  input: { baseUrl: string; accessToken: string },
  deps: HttpDeps = {},
): Promise<ProAccountResponse> {
  const nowFn = deps.nowFn ?? Date.now;
  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-account',
    url: `${normalizeBaseUrl(input.baseUrl)}/v1/me/account`,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    retryOnTimeout: true,
    init: {
      method: 'GET',
      headers: { authorization: `Bearer ${input.accessToken}` },
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });
  return readCloudResponse(response, ProAccountResponseSchema, 'account profile');
}

/**
 * Signs out on this device: clears the stored session, then asks Inlay Cloud (`POST /v1/auth/logout`)
 * to end it. Not reaching the server is not a failure for the user: the refresh token is already
 * gone from this device, so the session cannot be renewed, and its access token expires on its own.
 */
export async function logoutProSession(
  input: { baseUrl: string; accessToken?: string; storage?: StorageAreaLike },
  deps: HttpDeps = {},
): Promise<void> {
  await clearStoredCloudSession(input.storage);
  if (!input.accessToken) {
    return;
  }
  const nowFn = deps.nowFn ?? Date.now;
  try {
    await fetchWithBoundedRetry({
      provider: 'inlay-cloud-logout',
      url: `${normalizeBaseUrl(input.baseUrl)}/v1/auth/logout`,
      timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
      retryOnTimeout: false,
      maxAttempts: 1,
      init: {
        method: 'POST',
        headers: { authorization: `Bearer ${input.accessToken}` },
      },
      onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
      ...httpDeps(deps),
    });
  } catch (err) {
    // Deliberately not rethrown (see above); logged so a broken logout endpoint still shows up.
    logger.warn('cloud.logout_not_sent', { code: err instanceof InlayError ? err.code : 'unknown' });
  }
}

/** Permanently deletes the signed-in Pro account (`DELETE /v1/account`) and clears local storage. */
export async function deleteProAccount(
  input: { baseUrl: string; accessToken: string; storage?: StorageAreaLike },
  deps: HttpDeps = {},
): Promise<void> {
  const nowFn = deps.nowFn ?? Date.now;
  await fetchWithBoundedRetry({
    provider: 'inlay-cloud-delete-account',
    url: `${normalizeBaseUrl(input.baseUrl)}/v1/account`,
    timeoutMs: CLOUD_CLIENT_TIMEOUT_MS,
    retryOnTimeout: false,
    maxAttempts: 1,
    init: {
      method: 'DELETE',
      headers: { authorization: `Bearer ${input.accessToken}` },
    },
    onNonOkResponse: (res) => parseAndThrowCloudError(res, nowFn()),
    ...httpDeps(deps),
  });
  await clearStoredCloudSession(input.storage);
}

/**
 * Translates up to 12 sentences through Inlay Pro (`POST /v1/immerse`). Callers send only sentences
 * within the server's limits; anything else is our bug and fails before the request. A 401 is not
 * retried with a fresh anonymous session, because that session would be Free and refused anyway.
 */
export async function callCloudImmerse(
  input: CallCloudImmerseInput,
  deps: HttpDeps = {},
): Promise<CloudImmerseResult> {
  const token = input.accessToken.trim();
  if (!token) {
    throw new InlayError('unauthenticated', 'Inlay Pro session is missing. Reconnect in Settings.');
  }
  const wire = CloudImmerseRequestSchema.safeParse({
    source_lang: input.sourceLang,
    target_lang: input.targetLang,
    gloss_lang: input.glossLang,
    style: input.style,
    level: levelForTranslation(input.targetLang, input.level),
    due_hints: input.dueHints
      .filter((h) => codePointLength(h) <= MAX_CLOUD_IMMERSE_DUE_HINT_CHARS)
      .slice(0, MAX_CLOUD_IMMERSE_DUE_HINTS),
    sentences: input.sentences.map((s) => ({ id: s.sentenceId, text: s.text })),
  });
  if (!wire.success) {
    throw new InlayError('invalid_request', 'Invalid Cloud sentence translation request.');
  }

  const nowFn = deps.nowFn ?? Date.now;
  const response = await fetchWithBoundedRetry({
    provider: 'inlay-cloud-immerse',
    url: `${normalizeBaseUrl(input.cloudBaseUrl)}/v1/immerse`,
    timeoutMs: CLOUD_IMMERSE_TIMEOUT_MS,
    // Paid generation, sent once: the server answers 503 for upstream timeouts and junk output it has
    // already charged, and a reset connection may hide a finished call. The user retries by hand.
    retryOnTimeout: false,
    maxAttempts: 1,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(wire.data),
    },
    onNonOkResponse: (res) =>
      parseAndThrowCloudError(
        res,
        nowFn(),
        'Sentence and Paragraph immersion need Inlay Pro or your own API key in Settings.',
        'upgrade_pro',
      ),
    ...httpDeps(deps),
  });

  const body = await readCloudResponse(response, CloudImmerseResponseSchema, 'sentence translation');
  const sentIds = new Set(wire.data.sentences.map((s) => s.id));
  return {
    // Results for ids we did not send are dropped, like every other translation provider.
    results: body.results
      .filter((r) => sentIds.has(r.id))
      .map((r) => ({ id: r.id, translated: r.translated, tokens: r.tokens.map((t) => ({ ...t })) })),
    quota: {
      immerseRemaining: body.quota.immerse_remaining,
      immerseLimit: body.quota.immerse_limit,
      resetsAt: body.quota.resets_at,
      ...(body.quota.is_trial ? { isTrial: true } : {}),
    },
  };
}
