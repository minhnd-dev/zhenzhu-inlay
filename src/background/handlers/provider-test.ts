import { InlayError, InlayInvariantError } from '../../shared/errors.js';
import { BYOK_PROVIDER_PRESETS } from '../../shared/settings.js';
import { type ExtensionResponse } from '../../shared/types.js';
import {
  applyProviderOverrides,
  createByokLlm,
  resolveTranslation,
  resolveWordSense,
  type TranslationRoute,
  type WordSenseRoute,
} from '../byok.js';
import { getCloudAccessToken, resolveCloudContext } from '../cloud-session.js';
import { clearCloudQuotaCooldown, writeCloudQuotaCooldown } from '../cloud-quota-cooldown.js';
import {
  fetchCloudQuota,
  testCloudHealth,
  verifyCloudWithTurnstile,
} from '../providers/cloud-client.js';
import { decisionEndpointLabel, testDecisionEndpoint } from '../providers/gemini-decision.js';
import { httpDeps, type HttpDeps } from '../providers/http.js';
import { type HandlerContext, type MessageOf } from './context.js';

type TestProviderMessage = MessageOf<'TEST_PROVIDER'>;

interface ProviderCheck {
  ok: boolean;
  statusCode?: string;
  detail: string;
}

export async function handleTestProvider(
  msg: TestProviderMessage,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  return msg.payload.mode === 'byok' ? testByokProvider(msg, ctx) : testManagedCloud(msg, ctx);
}

/** Runs a check and turns a failure into the message shown next to the "Test" button. */
async function runCheck(check: () => Promise<void>, okDetail: string, failDetail: string): Promise<ProviderCheck> {
  try {
    await check();
    return { ok: true, detail: okDetail };
  } catch (err) {
    return {
      ok: false,
      statusCode: err instanceof InlayError ? err.code : 'unavailable',
      detail: err instanceof InlayError ? err.message : failDetail,
    };
  }
}

type SectionRoute = Exclude<WordSenseRoute | TranslationRoute, { kind: 'inlay_cloud' }>;

function routeLabel(route: SectionRoute): string {
  switch (route.kind) {
    case 'decision':
      return `${decisionEndpointLabel(route.endpoint)} (${route.endpoint.model})`;
    case 'llm':
      return `${BYOK_PROVIDER_PRESETS[route.llm.provider].label} (${route.llm.model})`;
    case 'unconfigured':
      return 'Provider';
    default: {
      const unknownRoute: never = route;
      throw new InlayInvariantError(`Unhandled section route ${String(unknownRoute)}`);
    }
  }
}

function sameLlm(a: SectionRoute, b: SectionRoute): boolean {
  return (
    a.kind === 'llm' &&
    b.kind === 'llm' &&
    a.llm.provider === b.llm.provider &&
    a.llm.model === b.llm.model &&
    a.llm.baseUrl === b.llm.baseUrl &&
    a.llm.apiKey === b.llm.apiKey
  );
}

async function checkSection(route: SectionRoute, deps: HttpDeps): Promise<ProviderCheck> {
  const label = routeLabel(route);
  switch (route.kind) {
    case 'unconfigured':
      return { ok: false, statusCode: 'unauthenticated', detail: route.message };
    case 'decision':
      return runCheck(
        async () => {
          await testDecisionEndpoint(route.endpoint, deps);
        },
        `${label} connected`,
        `${label} failed`,
      );
    case 'llm':
      return runCheck(
        () => createByokLlm(route.llm, deps).testConnection(),
        `${label} connected`,
        `${label} failed`,
      );
    default: {
      const unknownRoute: never = route;
      throw new InlayInvariantError(`Unhandled section route ${String(unknownRoute)}`);
    }
  }
}

/** Checks each section that uses the user's own keys, as the form shows them (saved or not). */
async function testByokProvider(
  msg: TestProviderMessage,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { deps, nowFn } = ctx;
  const providerDeps = httpDeps(deps);
  const startedAt = nowFn();
  const settings = applyProviderOverrides(ctx.settings, msg.payload);
  const word = resolveWordSense(settings);
  const translation = resolveTranslation(settings);
  const wordRoute = word.kind === 'inlay_cloud' ? null : word;
  const translationRoute = translation.kind === 'inlay_cloud' ? null : translation;
  const routes = [wordRoute, translationRoute].filter((r): r is SectionRoute => r !== null);

  if (routes.length === 0) {
    throw new InlayError('invalid_request', 'Both sections use Inlay Cloud; use "Check connection" instead.');
  }
  const firstUnconfigured = routes.find((r) => r.kind === 'unconfigured');
  if (firstUnconfigured?.kind === 'unconfigured' && routes.every((r) => r.kind === 'unconfigured')) {
    throw new InlayError('unauthenticated', firstUnconfigured.message);
  }

  const checks: { wordSense?: ProviderCheck; translation?: ProviderCheck } = {};
  if (wordRoute) {
    checks.wordSense = await checkSection(wordRoute, providerDeps);
  }
  if (translationRoute) {
    // One request when both sections use the same LLM.
    checks.translation =
      wordRoute && checks.wordSense && sameLlm(wordRoute, translationRoute)
        ? checks.wordSense
        : await checkSection(translationRoute, providerDeps);
  }

  const wordOk = wordRoute ? Boolean(checks.wordSense?.ok) : true;
  const translationOk = translationRoute ? Boolean(checks.translation?.ok) : true;
  const primary = translationRoute ?? wordRoute;
  const detail = [checks.wordSense?.detail, checks.translation === checks.wordSense ? undefined : checks.translation?.detail]
    .filter((d): d is string => d !== undefined)
    .join(' · ');

  return {
    ok: true,
    type: 'TEST_PROVIDER',
    data: {
      ok: wordOk && translationOk,
      latencyMs: Math.max(0, nowFn() - startedAt),
      capabilities: { wsd: wordOk, immerse: translationRoute ? translationOk : false },
      detail,
      ...(primary ? { providerLabel: routeLabel(primary) } : {}),
      ...(primary?.kind === 'llm' ? { model: primary.llm.model } : {}),
      checks,
    },
  };
}

async function testManagedCloud(
  msg: TestProviderMessage,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { deps, nowFn } = ctx;
  const providerDeps = httpDeps(deps);
  const cloud = resolveCloudContext(deps);

  if (msg.payload.turnstileToken !== undefined) {
    const verified = await verifyCloudWithTurnstile(
      {
        baseUrl: cloud.baseUrl,
        turnstileToken: msg.payload.turnstileToken,
        extensionVersion: cloud.extensionVersion,
        ...(cloud.storage ? { storage: cloud.storage } : {}),
      },
      providerDeps,
    );
    await clearCloudQuotaCooldown(cloud.storage);
    return {
      ok: true,
      type: 'TEST_PROVIDER',
      data: {
        ok: verified.health.ok,
        latencyMs: verified.health.latencyMs,
        capabilities: { wsd: true, immerse: false },
        detail: `Inlay Free Cloud connected (${verified.session.dailyWsdLimit} WSD/day · Word/Phrase WSD only)`,
        providerLabel: 'Inlay Free Cloud',
        quotaLimit: verified.session.dailyWsdLimit,
      },
    };
  }

  const health = await testCloudHealth(cloud.baseUrl, providerDeps);
  let quotaSuffix = '';
  let quotaRemaining: number | undefined;
  let quotaLimit: number | undefined;
  let isPro = false;
  try {
    const token = await getCloudAccessToken(deps, cloud, providerDeps);
    if (token) {
      const quota = await fetchCloudQuota(cloud.baseUrl, token, providerDeps);
      isPro = quota.tier === 'paid';
      quotaRemaining = quota.wsd_remaining;
      quotaLimit = quota.wsd_limit;
      quotaSuffix = ` · ${quota.wsd_remaining}/${quota.wsd_limit} WSD left today`;
      if (quota.wsd_remaining > 0) {
        await clearCloudQuotaCooldown(cloud.storage);
      } else {
        const resetsAtMs = Date.parse(quota.resets_at);
        const currentMs = nowFn();
        if (Number.isFinite(resetsAtMs) && resetsAtMs > currentMs) {
          await writeCloudQuotaCooldown(cloud.storage, resetsAtMs, currentMs);
        }
      }
    }
  } catch {
    // Best-effort quota check; health check still passes if session/Turnstile is pending.
  }

  return {
    ok: true,
    type: 'TEST_PROVIDER',
    data: {
      ok: health.ok,
      latencyMs: health.latencyMs,
      capabilities: { wsd: true, immerse: isPro },
      detail: isPro
        ? `Inlay Pro connected (Word, Phrase, Sentence & Paragraph)${quotaSuffix}`
        : `Inlay Free Cloud (Word/Phrase WSD only)${quotaSuffix}`,
      providerLabel: isPro ? 'Inlay Pro' : 'Inlay Free Cloud',
      ...(quotaRemaining !== undefined ? { quotaRemaining } : {}),
      ...(quotaLimit !== undefined ? { quotaLimit } : {}),
    },
  };
}
