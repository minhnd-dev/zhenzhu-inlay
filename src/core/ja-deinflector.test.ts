import { describe, expect, it } from 'vitest';
import {
  deinflectJapanese,
  resolveJapaneseLemma,
  segmentJapaneseContentWords,
} from './ja-deinflector.js';

describe('Japanese Yomitan-style deinflector', () => {
  it.each<{ surface: string; expectedLemma: string; family: string }>([
    // Ichidan
    { surface: '食べなかった', expectedLemma: '食べる', family: 'ichidan negative past' },
    { surface: '食べられない', expectedLemma: '食べる', family: 'ichidan passive/potential negative' },
    { surface: '食べられなかった', expectedLemma: '食べる', family: 'ichidan chained passive+negative+past' },
    { surface: '見ていました', expectedLemma: '見る', family: 'ichidan progressive polite past' },
    { surface: '見ている', expectedLemma: '見る', family: 'ichidan progressive' },
    { surface: '見ませんでした', expectedLemma: '見る', family: 'ichidan polite negative past' },
    { surface: '食べたかった', expectedLemma: '食べる', family: 'ichidan tai past' },
    // Godan (u, ku, gu, su, tsu, nu, bu, mu, ru)
    { surface: '買った', expectedLemma: '買う', family: 'godan -u past' },
    { surface: '書かない', expectedLemma: '書く', family: 'godan -ku negative' },
    { surface: '書いた', expectedLemma: '書く', family: 'godan -ku past' },
    { surface: '泳いだ', expectedLemma: '泳ぐ', family: 'godan -gu past' },
    { surface: '話します', expectedLemma: '話す', family: 'godan -su polite' },
    { surface: '話した', expectedLemma: '話す', family: 'godan -su past' },
    { surface: '待った', expectedLemma: '待つ', family: 'godan -tsu past' },
    { surface: '死んだ', expectedLemma: '死ぬ', family: 'godan -nu past' },
    { surface: '遊んだ', expectedLemma: '遊ぶ', family: 'godan -bu past' },
    { surface: '飲んだ', expectedLemma: '飲む', family: 'godan -mu past' },
    { surface: '飲まない', expectedLemma: '飲む', family: 'godan -mu negative' },
    { surface: '帰った', expectedLemma: '帰る', family: 'godan -ru past' },
    { surface: '行った', expectedLemma: '行く', family: 'godan irregular iku past' },
    // i-adjective
    { surface: '高くない', expectedLemma: '高い', family: 'i-adj negative' },
    { surface: '高くなかった', expectedLemma: '高い', family: 'i-adj negative past' },
    { surface: '高かった', expectedLemma: '高い', family: 'i-adj past' },
    { surface: '良かった', expectedLemma: '良い', family: 'i-adj irregular yoi past' },
    // na-adjective
    { surface: '静かだった', expectedLemma: '静か', family: 'na-adj past' },
    { surface: '静かではない', expectedLemma: '静か', family: 'na-adj negative' },
    { surface: '静かでした', expectedLemma: '静か', family: 'na-adj polite past' },
    // irregular kuru
    { surface: '来ない', expectedLemma: '来る', family: 'kuru kanji negative' },
    { surface: '来た', expectedLemma: '来る', family: 'kuru kanji past' },
    { surface: '来ます', expectedLemma: '来る', family: 'kuru kanji polite' },
    { surface: 'こない', expectedLemma: '来る', family: 'kuru kana negative -> 来る' },
    { surface: 'こない', expectedLemma: 'くる', family: 'kuru kana negative -> くる' },
    // irregular suru
    { surface: 'しない', expectedLemma: 'する', family: 'suru negative' },
    { surface: 'した', expectedLemma: 'する', family: 'suru past' },
    { surface: 'します', expectedLemma: 'する', family: 'suru polite' },
    { surface: 'できる', expectedLemma: 'する', family: 'suru potential' },
    { surface: '勉強した', expectedLemma: '勉強する', family: 'noun+suru past' },
  ])('deinflects $family: $surface -> $expectedLemma', ({ surface, expectedLemma }) => {
    const candidates = deinflectJapanese(surface).map((c) => c.term);
    expect(candidates).toContain(expectedLemma);

    const known = new Set([expectedLemma]);
    expect(resolveJapaneseLemma(surface, known)).toBe(expectedLemma);
  });

  it('resolves via dictionarySet when word is unknown and returns surface when no hit', () => {
    const known = new Set<string>(['行く']);
    const dict = new Set<string>(['食べる', '飲む']);

    expect(resolveJapaneseLemma('食べられなかった', known, dict)).toBe('食べる');
    expect(resolveJapaneseLemma('未知語', known, dict)).toBe('未知語');
  });

  it('segments Japanese content words while filtering particles and punctuation', () => {
    const words = segmentJapaneseContentWords('私は昨日、新しい本を読みました。');
    expect(words).toContain('昨日');
    expect(words).toContain('新しい');
    expect(words).toContain('本');
    expect(words).not.toContain('は');
    expect(words).not.toContain('を');
    expect(words).not.toContain('。');
  });
});
