import { beforeAll, describe, expect, it } from 'vitest';
import { createPackLoader, type LoadedLanguagePacks } from '../shared/pack-loader.js';
import type { DueCardEntry } from '../shared/types.js';
import { createLocalPackFetch } from '../test-support/local-pack-fetch.mjs';
import { createInitialFsrsCard } from './fsrs.js';
import { findPackMatchesInBlock } from './pack-matcher.js';
import { maxTargetBandForLevel, type LearnerWords } from './span-selection.js';

const NOW = new Date('2026-12-01T00:00:00Z');

function makeCard(lemma: string, gloss = '', targetLang: DueCardEntry['targetLang'] = 'ja'): DueCardEntry {
  return {
    key: `${targetLang}:${lemma}`,
    targetLang,
    lemma,
    reading: '',
    gloss,
    fsrsCard: createInitialFsrsCard(NOW),
    source: 'local',
    dueAt: NOW.getTime(),
    updatedAt: NOW.getTime(),
  };
}

function makeLearner(opts: {
  due?: string[];
  known?: string[];
  explicit?: string[];
  maxTargetBand?: number;
} = {}): LearnerWords {
  const explicit = opts.explicit ?? [];
  return {
    allKnown: new Set([...(opts.known ?? []), ...explicit]),
    explicitKnown: new Set(explicit),
    dueCards: new Map((opts.due ?? []).map((l) => [l, makeCard(l)])),
    ...(opts.maxTargetBand !== undefined ? { maxTargetBand: opts.maxTargetBand } : {}),
  };
}

describe('pack-matcher (en <-> ja v2 packs)', () => {
  let enJaPacks: LoadedLanguagePacks;
  let jaEnPacks: LoadedLanguagePacks;

  beforeAll(async () => {
    const loader = createPackLoader({
      getUrl: (relPath) => relPath,
      fetchImpl: createLocalPackFetch(),
    });
    const fwd = await loader.load('en', 'ja');
    if (!fwd) throw new Error('Failed to load bundled en->ja pack');
    enJaPacks = fwd;

    const rev = await loader.load('ja', 'en');
    if (!rev) throw new Error('Failed to load bundled ja->en pack');
    jaEnPacks = rev;
  });

  it('prevents matching inside multi-word compounds and hyphenated tokens', () => {
    const learner = makeLearner({ maxTargetBand: 2 });
    const hits = findPackMatchesInBlock(
      'I ate a hot dog near the White House in a dog-friendly park.',
      enJaPacks,
      [],
      learner,
      0,
      true,
    );
    const matchedWords = hits.map((h) => h.matchedText.toLowerCase());
    expect(matchedWords).not.toContain('dog');
    expect(matchedWords).not.toContain('house');
    expect(matchedWords).not.toContain('friendly');
    expect(matchedWords).toContain('park');
  });

  it('skips mid-sentence multi-word capitalized proper noun runs and forces WSD on mid-sentence caps', () => {
    const learner = makeLearner({ maxTargetBand: 2 });
    const hits = findPackMatchesInBlock(
      'Fans watched the FA Cup final at Tsukiji Fish Market wearing a Blue Jacket, and Tourism grew.',
      enJaPacks,
      [],
      learner,
      0,
      false,
    );
    const lowerMatched = hits.map((h) => h.matchedText.toLowerCase());
    expect(lowerMatched).not.toContain('cup');
    expect(lowerMatched).not.toContain('fish');
    expect(lowerMatched).not.toContain('market');
    expect(lowerMatched).not.toContain('blue');
    expect(lowerMatched).not.toContain('jacket');

    // Mid-sentence single capitalized word ("Tourism") is forced to isAmbiguous: true
    const tourism = hits.find((h) => h.matchedText === 'Tourism');
    expect(tourism).toBeDefined();
    expect(tourism?.isAmbiguous).toBe(true);
  });

  it('forces WSD on -ing and -ed surface forms even when lemma is localSafe', () => {
    const learner = makeLearner({ maxTargetBand: 3 });
    const hits = findPackMatchesInBlock(
      'We are studying linguistics and traveled across Kyushu.',
      enJaPacks,
      [],
      learner,
      0,
      false,
    );
    for (const hit of hits) {
      if (/(?:ing|ed)$/i.test(hit.matchedText)) {
        expect(hit.isAmbiguous).toBe(true);
      }
    }
  });

  it('keeps a beginner on first-band words and leaves Manual learners every band', () => {
    const beginnerBand = maxTargetBandForLevel('ja', 'beginner', [], new Set());
    const manualBand = maxTargetBandForLevel('ja', 'none', [], new Set());
    const band = (b: number | undefined) => (b === undefined ? {} : { maxTargetBand: b });
    const knowsRyokou = { known: ['旅行'], explicit: ['旅行'] };
    const tourismFor = (learner: LearnerWords) =>
      findPackMatchesInBlock('Modern tourism grows rapidly.', enJaPacks, [], learner, 0, false)
        .find((h) => h.matchedText.toLowerCase() === 'tourism')
        ?.entry.senses.filter((s) => s.isMatch)
        .map((s) => s.targetText) ?? [];

    // 旅行 is N5 (band 0); 観光 is N3 (band 2), too far for someone starting from zero.
    expect(tourismFor(makeLearner(band(beginnerBand)))).toEqual(['旅行']);
    expect(tourismFor(makeLearner({ ...knowsRyokou, ...band(beginnerBand) }))).toEqual([]);
    // Manual used to be capped at band 0 too, so a learner who knew 旅行 got nothing here.
    expect(tourismFor(makeLearner({ ...knowsRyokou, ...band(manualBand) }))).toEqual(['観光']);
  });

  it('applies per-sense learner filtering for N5 vs N3 levels and explicitKnown vs due overrides', () => {
    // Compare N5 vs N3 learner on "tourism" (旅行=N4/band 1 vs 観光=N3/band 2)
    const n5Learner = makeLearner({ maxTargetBand: maxTargetBandForLevel('ja', 'jlpt_n5', [], new Set()) }); // 1
    const n3Learner = makeLearner({
      known: ['旅行'],
      explicit: ['旅行'],
      maxTargetBand: maxTargetBandForLevel('ja', 'jlpt_n4', [], new Set()), // 2 (N3)
    });

    const tourismN5 = findPackMatchesInBlock('Modern tourism grows rapidly.', enJaPacks, [], n5Learner, 0, false)
      .find((h) => h.matchedText.toLowerCase() === 'tourism');
    const tourismN3 = findPackMatchesInBlock('Modern tourism grows rapidly.', enJaPacks, [], n3Learner, 0, false)
      .find((h) => h.matchedText.toLowerCase() === 'tourism');

    expect(tourismN5?.entry.senses.filter((s) => s.isMatch).map((s) => s.targetText)).toEqual(['旅行']);
    expect(tourismN3?.entry.senses.filter((s) => s.isMatch).map((s) => s.targetText)).toEqual(['観光']);

    // For "safe" with 安全 explicitly known and 金庫 due: keeps 金庫 active while 安全 becomes distractor.
    const safeLearner = makeLearner({
      explicit: ['安全'],
      due: ['金庫'],
      maxTargetBand: 0,
    });
    const safeHit = findPackMatchesInBlock('Keep documents in the safe overnight.', enJaPacks, [], safeLearner, 0, false)
      .find((h) => h.matchedText.toLowerCase() === 'safe');
    expect(safeHit).toBeDefined();
    expect(safeHit?.entry.senses.some((s) => !s.isMatch && s.descriptionEn.length > 0)).toBe(true);
    expect(safeHit?.entry.senses.filter((s) => s.isMatch).map((s) => s.targetText)).toContain('金庫');
    expect(safeHit?.isAmbiguous).toBe(true); // WSD must still verify sense context!
  });

  it('keeps localSafe monosemous words like airport local-safe without WSD while routing off-target verbs like dictionary', () => {
    const learner = makeLearner({ maxTargetBand: 2 });
    const hits = findPackMatchesInBlock(
      'Wait at the airport and check the dictionary before writing.',
      enJaPacks,
      [],
      learner,
      0,
      false,
    );
    const airportHit = hits.find((h) => h.matchedText.toLowerCase() === 'airport');
    expect(airportHit).toBeDefined();
    expect(airportHit?.isAmbiguous).toBe(false);
    expect(airportHit?.entry.senses.filter((s) => s.isMatch)).toHaveLength(1);

    const dictHit = hits.find((h) => h.matchedText.toLowerCase() === 'dictionary');
    expect(dictHit).toBeDefined();
    expect(dictHit?.isAmbiguous).toBe(true); // Wiktionary lists a rare verb sense in off-target distractors
    expect(dictHit?.entry.senses.filter((s) => s.isMatch)).toHaveLength(1);
  });

  it('drops out-of-band words for N5 beginners unless due, and merges unreachable JLPT & longer/due personal cards', () => {
    const customCard = makeCard('量子力学', 'quantum mechanics');
    const n3Learner = makeLearner({ due: ['量子力学'], maxTargetBand: 4 });
    const hits = findPackMatchesInBlock(
      'Studying quantum mechanics with a friend.',
      enJaPacks,
      [customCard],
      n3Learner,
      0,
      true,
    );
    const quantum = hits.find((h) => h.matchedText === 'quantum mechanics');
    expect(quantum).toBeDefined();
    expect(quantum?.isAmbiguous).toBe(true);
    expect(quantum?.entry.lemma).toBe('量子力学');

    // Unreachable core-ja lemma (e.g. しかし has 0 incoming en-to-ja triggers) still works when personal
    const unreachableCard = makeCard('しかし', 'however; yet');
    const n5WithUnreachable = makeLearner({ due: ['しかし'], maxTargetBand: 0 });
    const hitsUnreach = findPackMatchesInBlock(
      'Yet the plan continues cleanly.',
      enJaPacks,
      [unreachableCard],
      n5WithUnreachable,
      0,
      false,
    );
    expect(hitsUnreach.some((h) => h.entry.lemma === 'しかし')).toBe(true);
  });

  it('guards sentence-initial capitalized runs, honorifics like Mr. Park, and short function words', () => {
    const learner = makeLearner({ maxTargetBand: 3 });
    const hits = findPackMatchesInBlock(
      'Airport Express runs past Mr. Park while his friend does not wait.',
      enJaPacks,
      [],
      learner,
      0,
      false,
    );
    // "Airport" starts a capitalized multi-word run so it must route through WSD (never local bypass)
    const airport = hits.find((h) => h.matchedText === 'Airport');
    expect(airport).toBeDefined();
    expect(airport?.isAmbiguous).toBe(true);
    expect(hits.some((h) => h.matchedText === 'Express')).toBe(false);

    // "Mr. Park" does not treat "Mr." as a sentence boundary -> Park is forced ambiguous or skipped
    const park = hits.find((h) => h.matchedText === 'Park');
    if (park) expect(park.isAmbiguous).toBe(true);

    // Closed function words never false-lemmatize ("his" -> "hi", "does" -> "doe")
    const lowerWords = hits.map((h) => h.matchedText.toLowerCase());
    expect(lowerWords).not.toContain('his');
    expect(lowerWords).not.toContain('does');
  });

  it('matches reverse ja -> en packs cleanly, sorts eligible senses first, and keeps WSD ambiguity', () => {
    const enLearner: LearnerWords = {
      allKnown: new Set(),
      explicitKnown: new Set(),
      dueCards: new Map([['bank', makeCard('bank', 'financial institution', 'en')]]),
    };
    const hits = findPackMatchesInBlock(
      '明日の天気が良ければ銀行と観光地に行きます。',
      jaEnPacks,
      [],
      enLearner,
      0,
      false,
    );
    const surfaces = hits.map((h) => h.matchedText);
    expect(surfaces).toContain('天気');
    expect(surfaces).toContain('銀行');
    expect(surfaces).toContain('観光');
    const bankHit = hits.find((h) => h.matchedText === '銀行');
    expect(bankHit?.isAmbiguous).toBe(true);
    expect(bankHit?.entry.senses.slice(0, 8).some((s) => s.isMatch && s.targetText === 'bank')).toBe(true);
  });
});
