import { z } from 'zod';
import {
  type StorageAreaLike
} from '../shared/settings.js';

export const CLOUD_QUOTA_COOLDOWN_STORAGE_KEY = 'inlay_cloud_quota_cooldown';

export const DAILY_QUOTA_THRESHOLD_MS = 60_000;

export const MAX_QUOTA_COOLDOWN_MS = 24 * 60 * 60 * 1000;

const CloudQuotaCooldownSchema = z.object({
  exhaustedUntilMs: z.number().finite().positive(),
});

export async function readActiveCloudQuotaCooldown(
  storage: StorageAreaLike | undefined,
  nowMs: number,
): Promise<number | undefined> {
  if (!storage) {
    return undefined;
  }
  try {
    const stored = await storage.get(CLOUD_QUOTA_COOLDOWN_STORAGE_KEY);
    const parsed = CloudQuotaCooldownSchema.safeParse(stored[CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]);
    if (!parsed.success) {
      return undefined;
    }
    const { exhaustedUntilMs } = parsed.data;
    if (exhaustedUntilMs > nowMs + MAX_QUOTA_COOLDOWN_MS) {
      await clearCloudQuotaCooldown(storage);
      return undefined;
    }
    if (exhaustedUntilMs > nowMs && exhaustedUntilMs <= nowMs + MAX_QUOTA_COOLDOWN_MS) {
      return exhaustedUntilMs;
    }
  } catch {
    // Best-effort storage read; never fail viewport processing.
  }
  return undefined;
}

export async function writeCloudQuotaCooldown(
  storage: StorageAreaLike | undefined,
  untilMs: number,
  nowMs: number,
): Promise<void> {
  const clamped = Math.min(untilMs, nowMs + MAX_QUOTA_COOLDOWN_MS);
  if (!storage || !Number.isFinite(clamped) || clamped <= nowMs) {
    return;
  }
  try {
    await storage.set({
      [CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]: { exhaustedUntilMs: clamped },
    });
  } catch {
    // Best-effort storage write; never crash request handling.
  }
}

export async function clearCloudQuotaCooldown(storage: StorageAreaLike | undefined): Promise<void> {
  if (!storage) {
    return;
  }
  try {
    await storage.set({ [CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]: null });
  } catch {
    // Best-effort cleanup.
  }
}
