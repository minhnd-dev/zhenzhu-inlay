import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import {
  handleInProcess,
  openTestDb,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';

/** Parsed log lines the default sink wrote through console.warn / console.error. */
function captureLogs() {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const events = (spy: typeof warn) =>
    spy.mock.calls.map((call) => JSON.parse(String(call[0])) as { event: string; meta?: Record<string, unknown> });
  return { warnings: () => events(warn), errors: () => events(error) };
}

describe('background router failure logging', () => {
  useFreshIndexedDb();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs an expected failure the user can act on as a warning, not an error', async () => {
    const { db, storage } = await openTestDb();
    // Testing a provider with no key at all: the user can fix it by adding one.
    await saveTestSettings(storage, { wordSenseProvider: 'deepseek', translationProvider: 'deepseek' });
    const logs = captureLogs();

    const res = await handleInProcess({ type: 'TEST_PROVIDER', payload: { mode: 'byok' } }, { db, storage });

    expect(res).toMatchObject({ ok: false, error: { code: 'unauthenticated' } });
    expect(logs.warnings()).toContainEqual(
      expect.objectContaining({ event: 'background.message_failed', meta: { type: 'TEST_PROVIDER', code: 'unauthenticated' } }),
    );
    expect(logs.errors()).toEqual([]);
    db.close();
  });

  it('logs a broken invariant as an error saying what broke and where', async () => {
    const { db, storage } = await openTestDb();
    const card = createInitialFsrsCard(new Date('2026-11-28T10:00:00.000Z'));
    // A row no release would write: negative reps.
    await db.put('due_cards', {
      key: 'zh:银行',
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      gloss: 'bank',
      fsrsCard: { ...card, reps: -1 },
      source: 'local',
      dueAt: Date.parse(card.due),
      updatedAt: 0,
    });
    const logs = captureLogs();

    const res = await handleInProcess(
      { type: 'ADD_STUDY_WORD', payload: { targetLang: 'zh', lemma: '银行', gloss: 'bank' } },
      { db, storage },
    );

    expect(res).toMatchObject({ ok: false, error: { code: 'internal' } });
    const logged = logs.errors().find((e) => e.event === 'background.invariant_failed');
    expect(logged?.meta).toMatchObject({
      type: 'ADD_STUDY_WORD',
      message: expect.stringContaining('reps must be a non-negative integer'),
      where: expect.stringMatching(/^at /),
    });
    db.close();
  });
});
