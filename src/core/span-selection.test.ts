import { getPresetBands } from '../shared/presets.js';
import { describe, expect, it } from 'vitest';
import type { DueCardEntry, SpanReplacement, WordLexiconEntry } from '../shared/types.js';
import { createInitialFsrsCard } from './fsrs.js';
import {
  MAX_AMBIGUOUS_SPANS_PER_BLOCK,
  computeMaxByDensity,
  eligibleTargetLemmas,
  isStoredWordBlockUsable,
  lemmaTier,
  firstUnfinishedBand,
  maxTargetBandForLevel,
  planWordBlock,
  refreshReplacementsWithDueAndKnown,
  resolveSpanFromMatch,
  selectBoundedAmbiguousSpans,
  selectNonAdjacentSpans,
  spansTooClose,
  wordDecisionKey,
  type LearnerWords,
  type SelectionOptions,
} from './span-selection.js';
import type { CandidateWordMatch } from './zh-segmenter.js';

const NOW = new Date('2026-11-01T00:00:00Z');

function dueCard(lemma: string): DueCardEntry {
  return {
    key: `zh:${lemma}`,
    targetLang: 'zh',
    lemma,
    reading: '',
    gloss: '',
    fsrsCard: createInitialFsrsCard(NOW),
    source: 'local',
    dueAt: NOW.getTime(),
    updatedAt: NOW.getTime(),
  };
}

function learner(opts: { due?: string[]; known?: string[]; explicit?: string[] } = {}): LearnerWords {
  const explicit = opts.explicit ?? [];
  return {
    allKnown: new Set([...(opts.known ?? []), ...explicit]),
    explicitKnown: new Set(explicit),
    dueCards: new Map((opts.due ?? []).map((l) => [l, dueCard(l)])),
  };
}

function entry(lemma: string, ambiguous: boolean): WordLexiconEntry {
  return {
    id: `core:${lemma}`,
    targetLang: 'zh',
    lemma,
    reading: `${lemma}-reading`,
    glossEn: `${lemma}-gloss`,
    glossVi: '',
    level: 'hsk1',
    enTriggers: [lemma],
    viTriggers: [],
    targetTriggers: [],
    senses: ambiguous
      ? [
          { id: `${lemma}#a`, descriptionEn: 'a', targetText: lemma, isMatch: true },
          { id: `${lemma}#b`, descriptionEn: 'b', targetText: `${lemma}B`, isMatch: true },
          { id: `${lemma}#x`, descriptionEn: 'other word', targetText: `${lemma}X`, isMatch: false },
        ]
      : [{ id: `${lemma}#a`, descriptionEn: 'a', targetText: lemma, isMatch: true }],
    isAmbiguous: ambiguous,
  };
}

function match(lemma: string, start: number, ambiguous = false): CandidateWordMatch {
  return {
    spanId: `s_${lemma}_${start}`,
    start,
    end: start + lemma.length,
    matchedText: lemma,
    entry: entry(lemma, ambiguous),
    isAmbiguous: ambiguous,
  };
}

function span(lemma: string, start: number, confidence = 1): SpanReplacement {
  return {
    spanId: `s_${lemma}_${start}`,
    start,
    end: start + lemma.length,
    matchedText: lemma,
    replacementText: `${lemma}A`,
    lemma,
    reading: '',
    gloss: '',
    confidence,
    usedAi: false,
    isDue: false,
  };
}

/** English text of `words` words: density 100% allows one span per word. */
function englishText(words: number): string {
  return Array.from({ length: words }, () => 'word').join(' ');
}

const OPTIONS: SelectionOptions = { pageLang: 'en', densityPercent: 100, confidenceThreshold: 0.6 };

describe('lemmaTier', () => {
  it.each([
    { name: 'due beats explicitly known', l: learner({ due: ['w'], explicit: ['w'] }), tier: 1 },
    { name: 'explicitly known is never shown', l: learner({ explicit: ['w'] }), tier: null },
    { name: 'new to the learner', l: learner(), tier: 2 },
    { name: 'known from a preset', l: learner({ known: ['w'] }), tier: 3 },
  ])('$name', ({ l, tier }) => {
    expect(lemmaTier('w', l)).toBe(tier);
  });

  it('never reinforces a glue word the learner knows from a preset, but teaches it when new', () => {
    expect(lemmaTier('的', learner({ known: ['的'] }))).toBeNull();
    expect(lemmaTier('的', learner())).toBe(2);
  });
});

describe('computeMaxByDensity', () => {
  it.each([
    { text: englishText(20), lang: 'en' as const, density: 10, max: 2 },
    { text: englishText(3), lang: 'en' as const, density: 10, max: 1 },
    { text: '我'.repeat(40), lang: 'zh' as const, density: 25, max: 5 },
    { text: '   ', lang: 'ja' as const, density: 100, max: 1 },
  ])('$lang text of length $text.length at $density% allows $max', ({ text, lang, density, max }) => {
    expect(computeMaxByDensity(text, lang, density)).toBe(max);
  });

  it('counts English words, not characters', () => {
    const blockText = 'She strolled toward the bank and picked a crisp apple.';
    expect(computeMaxByDensity(blockText, 'en', 10)).toBe(1);
    expect(computeMaxByDensity(blockText, 'en', 25)).toBe(2);
  });
});

describe('spansTooClose', () => {
  it.each([
    { b: { start: 10, end: 12 }, close: true, why: 'overlapping' },
    { b: { start: 17, end: 19 }, close: true, why: 'gap of 7' },
    { b: { start: 18, end: 20 }, close: false, why: 'gap of exactly 8' },
  ])('$why → $close', ({ b, close }) => {
    expect(spansTooClose({ start: 8, end: 10 }, b)).toBe(close);
    expect(spansTooClose(b, { start: 8, end: 10 })).toBe(close);
  });
});

describe('resolveSpanFromMatch', () => {
  const noDue = new Map<string, DueCardEntry>();

  it('resolves a monosemous word locally without AI', () => {
    const resolved = resolveSpanFromMatch(match('apple', 0), undefined, noDue, 'en');
    expect(resolved).toMatchObject({ replacementText: 'apple', lemma: 'apple', confidence: 1, usedAi: false });
  });

  it.each([
    { name: 'no decision', decision: undefined },
    { name: 'a skip', decision: { spanId: 's', status: 'skip' as const, confidence: 0.9 } },
    {
      name: 'a sense of another word',
      decision: { spanId: 's', status: 'replace' as const, chosenSenseId: 'bank#x', confidence: 0.9 },
    },
    {
      name: 'an unknown sense id',
      decision: { spanId: 's', status: 'replace' as const, chosenSenseId: 'nope', confidence: 0.9 },
    },
  ])('shows nothing for an ambiguous word given $name', ({ decision }) => {
    expect(resolveSpanFromMatch(match('bank', 0, true), decision, noDue, 'en')).toBeNull();
  });

  it('uses the chosen sense and marks the span due only when that chosen target is due', () => {
    const resolved = resolveSpanFromMatch(
      match('bank', 0, true),
      { spanId: 's', status: 'replace', chosenSenseId: 'bank#b', confidence: 0.8 },
      learner({ due: ['bankB'] }).dueCards,
      'en',
    );
    expect(resolved).toMatchObject({
      lemma: 'bankB',
      replacementText: 'bankB',
      confidence: 0.8,
      usedAi: true,
      isDue: true,
    });
    expect(resolved?.fsrsCard).toBeDefined();

    // Another sense being due ('bank') must NOT mark 'bankB' as due.
    const notDue = resolveSpanFromMatch(
      match('bank', 0, true),
      { spanId: 's', status: 'replace', chosenSenseId: 'bank#b', confidence: 0.8 },
      learner({ due: ['bank'] }).dueCards,
      'en',
    );
    expect(notDue).toMatchObject({
      lemma: 'bankB',
      replacementText: 'bankB',
      isDue: false,
    });
    expect(notDue?.fsrsCard).toBeUndefined();
  });
});

describe('refreshReplacementsWithDueAndKnown', () => {
  it('drops words since marked known, keeps due ones, and refreshes the due card', () => {
    const stale: SpanReplacement = { ...span('old', 20), isDue: true, fsrsCard: createInitialFsrsCard(NOW) };
    const out = refreshReplacementsWithDueAndKnown(
      [span('known', 0), span('due', 10), stale],
      learner({ explicit: ['known', 'due'], due: ['due'] }),
    );
    expect(out.map((s) => [s.lemma, s.isDue, s.fsrsCard !== undefined])).toEqual([
      ['due', true, true],
      ['old', false, false],
    ]);
  });
});

describe('selectNonAdjacentSpans', () => {
  it('prefers due over new over reinforcement, whatever the confidence', () => {
    const selected = selectNonAdjacentSpans(
      [span('reinforce', 0, 1), span('fresh', 20, 0.7), span('review', 40, 0.65)],
      englishText(4), // 50% of 4 words: room for two
      { ...OPTIONS, densityPercent: 50 },
      learner({ due: ['review'], known: ['reinforce'] }),
    );
    expect(selected.map((s) => s.lemma)).toEqual(['fresh', 'review']);
  });

  it('drops spans under the confidence threshold and words never worth showing', () => {
    const selected = selectNonAdjacentSpans(
      [span('unsure', 0, 0.5), span('marked', 20), span('ok', 40)],
      englishText(10),
      OPTIONS,
      learner({ explicit: ['marked'] }),
    );
    expect(selected.map((s) => s.lemma)).toEqual(['ok']);
  });

  it('keeps spans apart, picking the more confident of two neighbours, and returns text order', () => {
    const selected = selectNonAdjacentSpans(
      [span('late', 40, 0.9), span('weak', 3, 0.7), span('strong', 0, 0.95)],
      englishText(10),
      OPTIONS,
      learner(),
    );
    expect(selected.map((s) => s.lemma)).toEqual(['strong', 'late']);
  });

  it('returns nothing when no candidate passes', () => {
    expect(selectNonAdjacentSpans([], englishText(10), OPTIONS, learner())).toEqual([]);
  });
});

describe('selectBoundedAmbiguousSpans', () => {
  it('takes every due word up to the block cap even with no density room left', () => {
    const due = Array.from({ length: 8 }, (_, i) => `d${i}`);
    const picked = selectBoundedAmbiguousSpans(
      [...due.map((l, i) => match(l, i * 20, true)), match('fresh', 200, true)],
      [span('local', 300)],
      1,
      learner({ due }),
    );
    expect(picked).toHaveLength(MAX_AMBIGUOUS_SPANS_PER_BLOCK);
    expect(picked.every((m) => m.entry.lemma.startsWith('d'))).toBe(true);
  });

  it('adds new words before reinforcement words while density has room', () => {
    const picked = selectBoundedAmbiguousSpans(
      [match('reinforce', 0, true), match('fresh', 20, true), match('fresh2', 40, true)],
      [],
      1,
      learner({ known: ['reinforce', 'reinforceB'] }),
    );
    // One free slot allows max(2, slots + 1) = 2 non-due words.
    expect(picked.map((m) => m.entry.lemma)).toEqual(['fresh', 'fresh2']);
  });

  it('falls back to crowded candidates only after well spaced ones', () => {
    const picked = selectBoundedAmbiguousSpans(
      [match('near', 2, true), match('far', 40, true)],
      [span('local', 0)],
      2,
      learner(),
    );
    expect(picked.map((m) => m.entry.lemma)).toEqual(['far', 'near']);
  });

  it('skips words never worth showing', () => {
    const picked = selectBoundedAmbiguousSpans(
      [match('marked', 0, true), match('的', 20, true)],
      [],
      5,
      learner({ explicit: ['marked', 'markedB', '的B'], known: ['的'] }),
    );
    expect(picked).toEqual([]);
  });
});

describe('planWordBlock', () => {
  it('skips the paid call when free words already fill the budget with new words', () => {
    const plan = planWordBlock(
      [match('apple', 0), match('bank', 20, true)],
      englishText(1),
      OPTIONS,
      learner(),
      'en',
    );
    expect(plan).toMatchObject({ skippedWsdByGate: true, ambiguousToResolve: [] });
  });

  it('always asks about a due ambiguous word', () => {
    const plan = planWordBlock(
      [match('apple', 0), match('bank', 20, true)],
      englishText(1),
      OPTIONS,
      learner({ due: ['bank'] }),
      'en',
    );
    expect(plan.skippedWsdByGate).toBe(false);
    expect(plan.ambiguousToResolve.map((m) => m.entry.lemma)).toEqual(['bank']);
  });

  it('stores free words even when known, but not ambiguous ones never worth showing', () => {
    const plan = planWordBlock(
      [match('apple', 0), match('bank', 20, true), match('river', 40, true)],
      englishText(10),
      OPTIONS,
      learner({ explicit: ['apple', 'bank', 'bankB'] }),
      'en',
    );
    expect(plan.matchesToStore.map((m) => m.entry.lemma)).toEqual(['apple', 'river']);
    expect(plan.ambiguousToResolve.map((m) => m.entry.lemma)).toEqual(['river']);
  });

  it('keeps an ambiguous word eligible when one sense is known but another sense target is due/new', () => {
    const safeMatch: CandidateWordMatch = {
      ...match('safe', 0, true),
      entry: {
        ...entry('安全', true),
        senses: [
          { id: 's0', descriptionEn: '(adj) not in danger', targetText: '安全', isMatch: false },
          { id: 's1', descriptionEn: '(n) strongbox', targetText: '金庫', isMatch: true },
        ],
      },
    };
    const plan = planWordBlock(
      [safeMatch],
      englishText(10),
      OPTIONS,
      learner({ explicit: ['安全'], due: ['金庫'] }),
      'en',
    );
    expect(plan.ambiguousToResolve.map((m) => m.spanId)).toEqual(['s_safe_0']);
  });
});

describe('isStoredWordBlockUsable', () => {
  const planFor = (matches: CandidateWordMatch[], l = learner()) =>
    planWordBlock(matches, englishText(10), OPTIONS, l, 'en');
  const keysOf = (matches: CandidateWordMatch[]) => matches.map(wordDecisionKey);

  it('reuses an entry that decided every word the plan asks about', () => {
    const matches = [match('bank', 0, true), match('river', 20, true)];
    expect(isStoredWordBlockUsable({ decided: keysOf(matches) }, planFor(matches))).toBe(true);
  });

  it('reuses an entry when the plan asks about nothing', () => {
    const plan = planWordBlock([match('apple', 0), match('bank', 20, true)], englishText(1), OPTIONS, learner(), 'en');
    expect(isStoredWordBlockUsable({ decided: [] }, plan)).toBe(true);
  });

  it('re-asks when a planned word was never decided, such as one the model left out', () => {
    const matches = [match('bank', 0, true), match('river', 20, true)];
    expect(isStoredWordBlockUsable({ decided: keysOf(matches.slice(0, 1)) }, planFor(matches))).toBe(false);
  });

  it('re-asks when a word that was trimmed away became due', () => {
    const matches = ['a', 'b', 'c', 'd', 'e', 'f'].map((lemma, i) => match(lemma, i * 20, true));
    const before = planFor(matches);
    const trimmed = matches.filter((m) => !before.ambiguousToResolve.includes(m));
    expect(trimmed.length).toBeGreaterThan(0);
    const stored = { decided: keysOf(before.ambiguousToResolve) };
    expect(isStoredWordBlockUsable(stored, before)).toBe(true);
    const dueLemma = trimmed[0]?.entry.lemma ?? '';
    expect(isStoredWordBlockUsable(stored, planFor(matches, learner({ due: [dueLemma] })))).toBe(false);
  });

  it('changes wordDecisionKey when eligible targets change (e.g. 安全 known, 金庫 due)', () => {
    const safeBoth = {
      ...match('safe', 0, true),
      entry: {
        ...entry('安全', true),
        senses: [
          { id: 's0', descriptionEn: '(adj) not in danger', targetText: '安全', isMatch: true },
          { id: 's1', descriptionEn: '(n) strongbox', targetText: '金庫', isMatch: true },
        ],
      },
    };
    const safeVaultOnly = {
      ...safeBoth,
      entry: {
        ...safeBoth.entry,
        senses: [
          { id: 's0', descriptionEn: '(adj) not in danger', targetText: '安全', isMatch: false },
          { id: 's1', descriptionEn: '(n) strongbox', targetText: '金庫', isMatch: true },
        ],
      },
    };
    expect(eligibleTargetLemmas(safeBoth)).toEqual(['安全', '金庫']);
    expect(wordDecisionKey(safeBoth)).not.toBe(wordDecisionKey(safeVaultOnly));
    expect(wordDecisionKey(safeVaultOnly)).toBe('0:4:金庫');
  });
});

describe('maxTargetBandForLevel', () => {
  const nothingKnown = new Set<string>();

  it('caps a beginner at the first band, leaves Manual uncapped, and shifts levels to i+1', () => {
    expect(maxTargetBandForLevel('ja', 'beginner', [], nothingKnown)).toBe(0);
    expect(maxTargetBandForLevel('zh', 'beginner', [], nothingKnown)).toBe(0);
    expect(maxTargetBandForLevel('ja', 'none', [], nothingKnown)).toBeUndefined();
    expect(maxTargetBandForLevel('ja', 'jlpt_n5', [], nothingKnown)).toBe(1);
    expect(maxTargetBandForLevel('ja', 'jlpt_n1', [], nothingKnown)).toBe(4);
  });

  it('opens the next band once a beginner knows most of the current one', () => {
    const bands = getPresetBands('zh');
    const hsk1 = bands[0]!;
    expect(maxTargetBandForLevel('zh', 'beginner', bands, nothingKnown)).toBe(0);
    const mostOfHsk1 = new Set(hsk1.slice(0, Math.ceil(hsk1.length * 0.8)));
    expect(maxTargetBandForLevel('zh', 'beginner', bands, mostOfHsk1)).toBe(1);
    const fewOfHsk1 = new Set(hsk1.slice(0, 10));
    expect(maxTargetBandForLevel('zh', 'beginner', bands, fewOfHsk1)).toBe(0);
  });

  it('never goes below the chosen level and never past the last band', () => {
    const bands = getPresetBands('zh');
    expect(maxTargetBandForLevel('zh', 'hsk3', bands, nothingKnown)).toBe(3);
    const everything = new Set(bands.flat());
    expect(maxTargetBandForLevel('zh', 'beginner', bands, everything)).toBe(5);
    expect(firstUnfinishedBand(bands, everything)).toBe(bands.length);
  });
});
