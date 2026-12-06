import {
  Rating,
  State,
  createEmptyCard,
  fsrs,
  generatorParameters,
  type Card,
  type Grade,
} from 'ts-fsrs';
import { assertInvariant, InlayError } from '../shared/errors.js';
import type {
  AnkiRating,
  FsrsStateCode,
  PinyinMode,
  SerializedFsrsCard,
} from '../shared/types.js';

export interface RatingPreview {
  rating: AnkiRating;
  intervalLabel: string;
  nextDue: string;
}

const FSRS_SCHEDULER = fsrs(
  generatorParameters({
    request_retention: 0.9,
    maximum_interval: 36500,
    enable_fuzz: false,
    enable_short_term: true,
  }),
);

const ANKI_TO_FSRS_GRADE: Record<AnkiRating, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

const ANKI_RATINGS: readonly AnkiRating[] = ['again', 'hard', 'good', 'easy'];

function assertUtcIsoDue(due: string, phase: 'before' | 'after'): void {
  const parsed = Date.parse(due);
  assertInvariant(
    !Number.isNaN(parsed) && due.endsWith('Z'),
    `FSRS card due must be a valid UTC ISO timestamp (${phase})`,
  );
}

function toFsrsStateCode(state: State): FsrsStateCode {
  switch (state) {
    case State.New:
      return 0;
    case State.Learning:
      return 1;
    case State.Review:
      return 2;
    case State.Relearning:
      return 3;
    default: {
      throw new InlayError('internal', 'Unexpected FSRS card state.');
    }
  }
}

function serializeCard(card: Card): SerializedFsrsCard {
  const dueIso = card.due.toISOString();
  const out: SerializedFsrsCard = {
    due: dueIso,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: toFsrsStateCode(card.state),
    ...(card.last_review !== undefined ? { last_review: card.last_review.toISOString() } : {}),
  };
  return out;
}

function deserializeCard(card: SerializedFsrsCard): Card {
  return {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as State,
    ...(card.last_review !== undefined ? { last_review: new Date(card.last_review) } : {}),
  };
}

function formatIntervalLabel(from: Date, to: Date): string {
  const diffMs = Math.max(0, to.getTime() - from.getTime());
  const diffMinutes = Math.round(diffMs / 60_000);
  if (diffMinutes < 1) {
    return '<1m';
  }
  if (diffMinutes < 60) {
    return `${diffMinutes}m`;
  }
  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h`;
  }
  const diffDays = Math.round(diffMs / 86_400_000);
  if (diffDays < 30) {
    return `${diffDays}d`;
  }
  const diffMonths = Math.round(diffDays / 30);
  if (diffMonths < 12) {
    return `${diffMonths}mo`;
  }
  const diffYears = (diffDays / 365).toFixed(1).replace(/\.0$/, '');
  return `${diffYears}y`;
}

/**
 * Creates a brand-new serialized FSRS card scheduled for immediate study.
 */
export function createInitialFsrsCard(now: Date = new Date()): SerializedFsrsCard {
  const card = createEmptyCard(now);
  const serialized = serializeCard(card);
  assertUtcIsoDue(serialized.due, 'after');
  assertInvariant(serialized.reps >= 0, 'Initial FSRS card reps must be >= 0');
  return serialized;
}

/**
 * Advances a serialized FSRS card for the given rating with pre/post pair assertions.
 */
export function scheduleFsrsRating(
  card: SerializedFsrsCard,
  rating: AnkiRating,
  now: Date = new Date(),
): SerializedFsrsCard {
  assertUtcIsoDue(card.due, 'before');
  assertInvariant(
    Number.isInteger(card.reps) && card.reps >= 0,
    'FSRS card reps must be >= 0 (before)',
  );

  const grade = ANKI_TO_FSRS_GRADE[rating];
  const result = FSRS_SCHEDULER.next(deserializeCard(card), now, grade);
  const next = serializeCard(result.card);

  assertUtcIsoDue(next.due, 'after');
  assertInvariant(
    Number.isInteger(next.reps) && next.reps >= card.reps,
    'FSRS card reps must be >= previous reps (after)',
  );

  return next;
}

/**
 * Computes human-readable interval previews and next due timestamps for all four ratings.
 */
export function getRatingPreviews(
  card: SerializedFsrsCard,
  now: Date = new Date(),
): Record<AnkiRating, RatingPreview> {
  assertUtcIsoDue(card.due, 'before');
  assertInvariant(
    Number.isInteger(card.reps) && card.reps >= 0,
    'FSRS card reps must be >= 0 (before)',
  );

  const previewLog = FSRS_SCHEDULER.repeat(deserializeCard(card), now);
  const out = {} as Record<AnkiRating, RatingPreview>;

  for (const rating of ANKI_RATINGS) {
    const grade = ANKI_TO_FSRS_GRADE[rating];
    const nextCard = previewLog[grade].card;
    out[rating] = {
      rating,
      intervalLabel: formatIntervalLabel(now, nextCard.due),
      nextDue: nextCard.due.toISOString(),
    };
  }

  return out;
}

/**
 * Determines whether pinyin/furigana reading should be shown inline or on hover.
 */
export function shouldShowReading(
  card: SerializedFsrsCard | undefined,
  mode: PinyinMode,
): boolean {
  if (mode === 'always') {
    return true;
  }
  if (mode === 'never') {
    return false;
  }
  if (!card) {
    return true;
  }
  return card.state !== 2 || card.stability < 3 || card.reps < 2;
}

/**
 * Maps numeric FSRS state code to a human-readable card state label.
 */
export function getFsrsStateLabel(
  card: SerializedFsrsCard,
): 'New' | 'Learning' | 'Review' | 'Relearning' {
  switch (card.state) {
    case 0:
      return 'New';
    case 1:
      return 'Learning';
    case 2:
      return 'Review';
    case 3:
      return 'Relearning';
  }
}
