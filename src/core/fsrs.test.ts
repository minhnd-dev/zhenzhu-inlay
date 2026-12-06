import { describe, expect, it } from 'vitest';
import { InlayInvariantError } from '../shared/errors.js';
import type { PinyinMode, SerializedFsrsCard } from '../shared/types.js';
import {
  createInitialFsrsCard,
  getFsrsStateLabel,
  getRatingPreviews,
  scheduleFsrsRating,
  shouldShowReading,
} from './fsrs.js';

describe('fsrs scheduler', () => {
  const fixedNow = new Date('2026-11-28T12:00:00.000Z');

  it('creates an initial New card with UTC ISO due timestamp and 0 reps', () => {
    const card = createInitialFsrsCard(fixedNow);
    expect(card.state).toBe(0);
    expect(card.reps).toBe(0);
    expect(card.due).toBe('2026-11-28T12:00:00.000Z');
    expect(getFsrsStateLabel(card)).toBe('New');
  });

  it('transitions ratings monotonically and produces valid UTC ISO timestamps', () => {
    const initial = createInitialFsrsCard(fixedNow);
    const afterGood = scheduleFsrsRating(initial, 'good', fixedNow);
    expect(afterGood.reps).toBe(1);
    expect(afterGood.due.endsWith('Z')).toBe(true);
    expect(Date.parse(afterGood.due)).toBeGreaterThan(fixedNow.getTime());
    expect(getFsrsStateLabel(afterGood)).toBe('Learning');

    const later = new Date('2026-11-29T12:00:00.000Z');
    const afterEasy = scheduleFsrsRating(afterGood, 'easy', later);
    expect(afterEasy.reps).toBe(2);
    expect(afterEasy.state).toBe(2);
    expect(getFsrsStateLabel(afterEasy)).toBe('Review');

    const evenLater = new Date(afterEasy.due);
    const afterAgain = scheduleFsrsRating(afterEasy, 'again', evenLater);
    expect(afterAgain.reps).toBe(3);
    expect(afterAgain.lapses).toBeGreaterThanOrEqual(1);
    expect(getFsrsStateLabel(afterAgain)).toBe('Relearning');
  });

  it('computes rating previews for all four ratings', () => {
    const initial = createInitialFsrsCard(fixedNow);
    const previews = getRatingPreviews(initial, fixedNow);
    expect(previews.again.rating).toBe('again');
    expect(previews.hard.rating).toBe('hard');
    expect(previews.good.rating).toBe('good');
    expect(previews.easy.rating).toBe('easy');
    expect(previews.again.intervalLabel.length).toBeGreaterThan(0);
    expect(Date.parse(previews.easy.nextDue)).toBeGreaterThan(Date.parse(previews.again.nextDue));
  });

  it('enforces pair assertions on invalid due timestamp or negative reps', () => {
    const badDue: SerializedFsrsCard = {
      ...createInitialFsrsCard(fixedNow),
      due: '2026-11-28T12:00:00+07:00',
    };
    expect(() => scheduleFsrsRating(badDue, 'good', fixedNow)).toThrow(InlayInvariantError);

    const badReps: SerializedFsrsCard = {
      ...createInitialFsrsCard(fixedNow),
      reps: -1,
    };
    expect(() => scheduleFsrsRating(badReps, 'good', fixedNow)).toThrow(InlayInvariantError);
  });

  it.each<{
    label: string;
    card: SerializedFsrsCard | undefined;
    mode: PinyinMode;
    expected: boolean;
  }>([
    { label: 'always shows even for mature card', card: { ...createInitialFsrsCard(fixedNow), state: 2, stability: 15, reps: 5 }, mode: 'always', expected: true },
    { label: 'never hides even when undefined', card: undefined, mode: 'never', expected: false },
    { label: 'auto shows when card is undefined', card: undefined, mode: 'auto', expected: true },
    { label: 'auto shows when state is Learning (1)', card: { ...createInitialFsrsCard(fixedNow), state: 1, stability: 10, reps: 4 }, mode: 'auto', expected: true },
    { label: 'auto shows when stability < 3', card: { ...createInitialFsrsCard(fixedNow), state: 2, stability: 2.9, reps: 4 }, mode: 'auto', expected: true },
    { label: 'auto shows when reps < 2', card: { ...createInitialFsrsCard(fixedNow), state: 2, stability: 6, reps: 1 }, mode: 'auto', expected: true },
    { label: 'auto fades out when mature Review card (state=2, stability>=3, reps>=2)', card: { ...createInitialFsrsCard(fixedNow), state: 2, stability: 3.0, reps: 2 }, mode: 'auto', expected: false },
  ])('shouldShowReading: $label', ({ card, mode, expected }) => {
    expect(shouldShowReading(card, mode)).toBe(expected);
  });
});
