import { describe, expect, it } from 'vitest';
import {
  defaultLevelForTarget,
  detectBrowserUiLanguage,
  getProficiencyLevels,
  hasReadingGuide,
  isSupportedImmersionPair,
  isValidLevelForTarget,
  levelForTranslation,
  normalizeUiLanguage,
} from './languages.js';

describe('LanguageRegistry & browser locale detection', () => {
  it('normalizes supported browser locales and falls back to English when unsupported', () => {
    expect(normalizeUiLanguage('vi-VN')).toBe('vi');
    expect(normalizeUiLanguage('zh-TW')).toBe('zh');
    expect(normalizeUiLanguage('zh_CN')).toBe('zh');
    expect(normalizeUiLanguage('ja-JP')).toBe('ja');
    expect(normalizeUiLanguage('ko-KR')).toBe('ko');
    expect(normalizeUiLanguage('es-419')).toBe('es');
    expect(normalizeUiLanguage('en-GB')).toBe('en');
    expect(normalizeUiLanguage('fr-FR')).toBe('en');
    expect(normalizeUiLanguage('de')).toBe('en');
    expect(normalizeUiLanguage('')).toBe('en');
    expect(detectBrowserUiLanguage('ko-KR')).toBe('ko');
    expect(detectBrowserUiLanguage('th-TH')).toBe('en');
  });

  it('enforces supported immersion pairs across EN, CJK, and ES', () => {
    expect(isSupportedImmersionPair('en', 'es')).toBe(true);
    expect(isSupportedImmersionPair('en', 'ko')).toBe(true);
    expect(isSupportedImmersionPair('en', 'zh')).toBe(true);
    expect(isSupportedImmersionPair('en', 'ja')).toBe(true);
    expect(isSupportedImmersionPair('en', 'en')).toBe(false);

    expect(isSupportedImmersionPair('zh', 'en')).toBe(true);
    expect(isSupportedImmersionPair('ja', 'en')).toBe(true);
    expect(isSupportedImmersionPair('ko', 'en')).toBe(true);
  });

  it('provides per-language proficiency scales and reading guide visibility', () => {
    expect(getProficiencyLevels('ko').map((l) => l.value)).toEqual([
      'topik1',
      'topik2',
      'topik3',
      'topik4',
      'topik5',
      'topik6',
    ]);
    expect(getProficiencyLevels('es').map((l) => l.value)).toEqual([
      'cefr_a1',
      'cefr_a2',
      'cefr_b1',
      'cefr_b2',
      'cefr_c1',
    ]);
    expect(isValidLevelForTarget('topik2', 'ko')).toBe(true);
    expect(isValidLevelForTarget('hsk2', 'ko')).toBe(false);
    expect(isValidLevelForTarget('beginner', 'ko')).toBe(true);
    expect(levelForTranslation('zh', 'beginner')).toBe('hsk1');
    expect(levelForTranslation('ja', 'beginner')).toBe('jlpt_n5');
    expect(levelForTranslation('es', 'beginner')).toBe('cefr_a1');
    expect(levelForTranslation('zh', 'hsk3')).toBe('hsk3');
    expect(defaultLevelForTarget('es')).toBe('cefr_a2');
    expect(hasReadingGuide('zh')).toBe(true);
    expect(hasReadingGuide('ja')).toBe(true);
    expect(hasReadingGuide('ko')).toBe(true);
    expect(hasReadingGuide('es')).toBe(false);
    expect(hasReadingGuide('en')).toBe(false);
  });
});
