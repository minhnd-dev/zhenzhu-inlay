import {
  clearL1Cache,
  countActiveSavedSentences,
  countDueCards,
  countKnownWords,
  getL1CacheCount,
  getSyncQueueCount,
} from '../../shared/db.js';
import {
  configuredKeySlots,
  sanitizeSettingsForBackup
} from '../../shared/settings.js';
import {
  type ExtensionResponse
} from '../../shared/types.js';
import { resolveCloudContext } from '../cloud-session.js';
import { CLOUD_SESSION_STORAGE_KEY, CloudSessionSchema } from '../providers/cloud-client.js';
import { type HandlerContext, type MessageOf } from './context.js';

export async function handleGetDashboardState(
  msg: MessageOf<'GET_DASHBOARD_STATE'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, settings, nowFn } = ctx;
  const lang = msg.payload?.targetLang ?? settings.targetLang;
  const [
    knownCount,
    dueCount,
    studyCount,
    savedCount,
    pendingSyncCount,
    l1CacheCount,
  ] = await Promise.all([
    countKnownWords(db, lang),
    countDueCards(db, lang, nowFn()),
    countDueCards(db, lang, Infinity),
    countActiveSavedSentences(db, lang),
    getSyncQueueCount(db),
    getL1CacheCount(db),
  ]);

  const cloud = resolveCloudContext(ctx.deps);
  let cloudTier: 'free' | 'paid' | undefined;
  let trialImmerseRemaining: number | undefined;
  if (cloud.storage) {
    const rawSession = await cloud.storage.get(CLOUD_SESSION_STORAGE_KEY);
    const parsedSession = CloudSessionSchema.safeParse(rawSession[CLOUD_SESSION_STORAGE_KEY]);
    if (parsedSession.success && Date.parse(parsedSession.data.expiresAt) > nowFn()) {
      cloudTier = parsedSession.data.tier;
      if (parsedSession.data.refreshToken) trialImmerseRemaining = parsedSession.data.trialImmerseRemaining;
    }
  }

  return {
    ok: true,
    type: 'GET_DASHBOARD_STATE',
    data: {
      settings: {
        ...sanitizeSettingsForBackup(settings),
        configuredKeys: configuredKeySlots(settings),
      },
      ...(cloudTier ? { cloudTier } : {}),
      cloudSessionVerified: Boolean(cloudTier),
      ...(trialImmerseRemaining !== undefined ? { trialImmerseRemaining } : {}),
      knownCount,
      dueCount,
      studyCount,
      savedCount,
      pendingSyncCount,
      l1CacheCount,
      recentSaved: [],
    },
  };
}

export async function handleClearL1Cache(
  _msg: MessageOf<'CLEAR_L1_CACHE'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db } = ctx;
  await clearL1Cache(db);
  return {
    ok: true,
    type: 'CLEAR_L1_CACHE',
    data: { cleared: true },
  };
}
