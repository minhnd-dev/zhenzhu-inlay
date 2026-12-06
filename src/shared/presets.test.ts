import { describe, expect, it } from 'vitest';
import {
  getCoreLexicon,
  getPresetLemmasUpToLevel,
  JA_CORE_LEXICON,
  ZH_CORE_LEXICON,
} from './presets.js';

describe('presets', () => {
  it('loads real cumulative HSK 1-6 wordlists with > 5,000 words at hsk6 and everyday basics at hsk1-4', () => {
    expect(getPresetLemmasUpToLevel('zh', 'none')).toEqual([]);
    expect(getPresetLemmasUpToLevel('zh', 'beginner')).toEqual([]);

    const hsk1 = getPresetLemmasUpToLevel('zh', 'hsk1');
    const hsk2 = getPresetLemmasUpToLevel('zh', 'hsk2');
    const hsk3 = getPresetLemmasUpToLevel('zh', 'hsk3');
    const hsk4 = getPresetLemmasUpToLevel('zh', 'hsk4');
    const hsk6 = getPresetLemmasUpToLevel('zh', 'hsk6');

    expect(hsk1.length).toBeGreaterThanOrEqual(250);
    expect(hsk2.length).toBeGreaterThan(hsk1.length);
    expect(hsk3.length).toBeGreaterThan(hsk2.length);
    expect(hsk4.length).toBeGreaterThan(hsk3.length);
    expect(hsk6.length).toBeGreaterThanOrEqual(5000);
    expect(new Set(hsk6).size).toBe(hsk6.length);

    const hsk4Set = new Set(hsk4);
    for (const word of [
      '大家', '一起', '然后', '回', '地铁', '时候', '今天', '超市',
      '情况', '东西', '帮助', '晚上', '分钟', '书', '做', '想',
      '看', '去', '买', '吃', '喝', '坐',
    ]) {
      expect(hsk4Set.has(word)).toBe(true);
    }
  });

  it('loads real ~2,000+ ZH CC-CEDICT/HSK lexicon with tone-marked pinyin, homonyms, and VI triggers', () => {
    expect(ZH_CORE_LEXICON.length).toBeGreaterThanOrEqual(2000);
    expect(getCoreLexicon('zh').length).toBe(ZH_CORE_LEXICON.length);

    const byLemma = new Map(ZH_CORE_LEXICON.map((e) => [e.lemma, e]));
    expect(byLemma.get('银行')?.isAmbiguous).toBe(true);
    expect(byLemma.get('苹果')?.isAmbiguous).toBe(false);
    expect(byLemma.get('医院')?.reading).toBe('yīyuàn');
    expect(byLemma.get('医院')?.viTriggers).toContain('bệnh viện');
    expect(byLemma.get('图书馆')?.enTriggers).toContain('library');
    expect(byLemma.get('绿色')?.reading).toBe('lǜsè');

    // Curated stopwords must not appear as triggers
    const stopwordTriggers = ZH_CORE_LEXICON.filter((e) =>
      e.enTriggers.some((t) => ['the', 'and', 'to', 'of', 'in'].includes(t)),
    );
    expect(stopwordTriggers).toEqual([]);
  });

  it('returns expanded cumulative JLPT N5-N1 presets (600+ words) and expanded JA core lexicon (80+ entries)', () => {
    expect(getPresetLemmasUpToLevel('ja', 'none')).toEqual([]);
    const n5 = getPresetLemmasUpToLevel('ja', 'jlpt_n5');
    const n4 = getPresetLemmasUpToLevel('ja', 'jlpt_n4');
    const n3 = getPresetLemmasUpToLevel('ja', 'jlpt_n3');
    const n2 = getPresetLemmasUpToLevel('ja', 'jlpt_n2');
    const n1 = getPresetLemmasUpToLevel('ja', 'jlpt_n1');

    expect(n5.length).toBeGreaterThanOrEqual(500);
    expect(n4.length).toBeGreaterThan(n5.length);
    expect(n3.length).toBeGreaterThan(n4.length);
    expect(n2.length).toBeGreaterThan(n3.length);
    expect(n1.length).toBeGreaterThanOrEqual(5000);
    expect(new Set(n1).size).toBe(n1.length);

    expect(JA_CORE_LEXICON.length).toBeGreaterThanOrEqual(80);
    expect(getCoreLexicon('ja').length).toBe(JA_CORE_LEXICON.length);
    expect(JA_CORE_LEXICON.some((e) => e.lemma === '図書館' && e.enTriggers.includes('library'))).toBe(true);
    expect(JA_CORE_LEXICON.some((e) => e.lemma === '銀行' && e.isAmbiguous)).toBe(true);
  });

  it('loads full-scale cumulative presets (>= 5,000 words) for KO, ES, and EN', () => {
    expect(getPresetLemmasUpToLevel('ko', 'none')).toEqual([]);
    const t1 = getPresetLemmasUpToLevel('ko', 'topik1');
    const t2 = getPresetLemmasUpToLevel('ko', 'topik2');
    const t3 = getPresetLemmasUpToLevel('ko', 'topik3');
    const t4 = getPresetLemmasUpToLevel('ko', 'topik4');
    const t5 = getPresetLemmasUpToLevel('ko', 'topik5');
    const t6 = getPresetLemmasUpToLevel('ko', 'topik6');
    expect(t1.length).toBeGreaterThanOrEqual(400);
    expect(t2.length).toBeGreaterThan(t1.length);
    expect(t3.length).toBeGreaterThan(t2.length);
    expect(t4.length).toBeGreaterThan(t3.length);
    expect(t5.length).toBeGreaterThan(t4.length);
    expect(t6.length).toBeGreaterThan(t5.length);
    expect(t6.length).toBeGreaterThanOrEqual(5000);
    expect(new Set(t1)).toContain('커피');

    expect(getPresetLemmasUpToLevel('es', 'none')).toEqual([]);
    const esA1 = getPresetLemmasUpToLevel('es', 'cefr_a1');
    const esC1 = getPresetLemmasUpToLevel('es', 'cefr_c1');
    expect(esA1.length).toBeGreaterThanOrEqual(400);
    expect(esC1.length).toBeGreaterThanOrEqual(5000);
    expect(new Set(esA1)).toContain('café');

    expect(getPresetLemmasUpToLevel('en', 'none')).toEqual([]);
    const enA1 = getPresetLemmasUpToLevel('en', 'cefr_a1');
    const enC1 = getPresetLemmasUpToLevel('en', 'cefr_c1');
    expect(enA1.length).toBeGreaterThanOrEqual(500);
    expect(enC1.length).toBeGreaterThanOrEqual(5000);
    expect(new Set(enA1)).toContain('coffee');
  });
});
