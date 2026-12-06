import type { NativeLang, PinyinMode, ProficiencyLevel, SourceLang, TargetLang } from './types.js';

export const SUPPORTED_UI_LANGS: readonly NativeLang[] = ['en', 'vi', 'zh', 'ja', 'ko', 'es'];
export const SUPPORTED_TARGET_LANGS: readonly TargetLang[] = ['zh', 'ja', 'ko', 'es', 'en'];
export const SUPPORTED_SOURCE_LANGS: readonly SourceLang[] = ['en', 'zh', 'ja', 'ko'];

export interface LanguageOption<T extends string> {
  value: T;
  nativeLabel: string;
  shortTag: string;
}

export const UI_LANGUAGE_OPTIONS: readonly LanguageOption<NativeLang>[] = [
  { value: 'en', nativeLabel: 'English', shortTag: 'EN' },
  { value: 'vi', nativeLabel: 'Tiếng Việt', shortTag: 'VI' },
  { value: 'zh', nativeLabel: '中文 (简体)', shortTag: 'ZH' },
  { value: 'ja', nativeLabel: '日本語', shortTag: 'JA' },
  { value: 'ko', nativeLabel: '한국어', shortTag: 'KO' },
  { value: 'es', nativeLabel: 'Español', shortTag: 'ES' },
];

export const TARGET_LANGUAGE_OPTIONS: readonly LanguageOption<TargetLang>[] = [
  { value: 'zh', nativeLabel: 'Chinese (中文)', shortTag: 'ZH' },
  { value: 'ja', nativeLabel: 'Japanese (日本語)', shortTag: 'JA' },
  { value: 'ko', nativeLabel: 'Korean (한국어)', shortTag: 'KO' },
  { value: 'es', nativeLabel: 'Spanish (Español)', shortTag: 'ES' },
  { value: 'en', nativeLabel: 'English', shortTag: 'EN' },
];

const IMMERSION_MATRIX: Record<SourceLang, ReadonlySet<TargetLang>> = {
  en: new Set<TargetLang>(['zh', 'ja', 'ko', 'es']),
  zh: new Set<TargetLang>(['en']),
  ja: new Set<TargetLang>(['en']),
  ko: new Set<TargetLang>(['en']),
};

/**
 * Spanish levels are not CEFR word lists (no open one exists). Each is the N most frequent words of
 * a subtitle corpus (FrequencyWords es_50k), so Settings shows "≈ A1" and says how many words it marks.
 * Keep in sync with `scripts/dicts/build-levels.mjs`.
 */
const SPANISH_LEVEL_TOP_WORDS: Partial<Record<ProficiencyLevel, number>> = {
  cefr_a1: 500,
  cefr_a2: 1200,
  cefr_b1: 2500,
  cefr_b2: 4000,
  cefr_c1: 5500,
};

/** How many of the most frequent Spanish words a Spanish level marks known, if `level` is one. */
export function spanishLevelTopWords(level: string): number | undefined {
  return Object.hasOwn(SPANISH_LEVEL_TOP_WORDS, level)
    ? SPANISH_LEVEL_TOP_WORDS[level as ProficiencyLevel]
    : undefined;
}

const LEVEL_SCALES: Record<TargetLang, readonly { value: ProficiencyLevel; label: string }[]> = {
  zh: [
    { value: 'hsk1', label: 'HSK 1' },
    { value: 'hsk2', label: 'HSK 2' },
    { value: 'hsk3', label: 'HSK 3' },
    { value: 'hsk4', label: 'HSK 4' },
    { value: 'hsk5', label: 'HSK 5' },
    { value: 'hsk6', label: 'HSK 6' },
  ],
  ja: [
    { value: 'jlpt_n5', label: 'JLPT N5' },
    { value: 'jlpt_n4', label: 'JLPT N4' },
    { value: 'jlpt_n3', label: 'JLPT N3' },
    { value: 'jlpt_n2', label: 'JLPT N2' },
    { value: 'jlpt_n1', label: 'JLPT N1' },
  ],
  ko: [
    { value: 'topik1', label: 'TOPIK 1' },
    { value: 'topik2', label: 'TOPIK 2' },
    { value: 'topik3', label: 'TOPIK 3' },
    { value: 'topik4', label: 'TOPIK 4' },
    { value: 'topik5', label: 'TOPIK 5' },
    { value: 'topik6', label: 'TOPIK 6' },
  ],
  // Approximate: see SPANISH_LEVEL_TOP_WORDS.
  es: [
    { value: 'cefr_a1', label: '≈ A1' },
    { value: 'cefr_a2', label: '≈ A2' },
    { value: 'cefr_b1', label: '≈ B1' },
    { value: 'cefr_b2', label: '≈ B2' },
    { value: 'cefr_c1', label: '≈ C1' },
  ],
  en: [
    { value: 'cefr_a1', label: 'CEFR A1' },
    { value: 'cefr_a2', label: 'CEFR A2' },
    { value: 'cefr_b1', label: 'CEFR B1' },
    { value: 'cefr_b2', label: 'CEFR B2' },
    { value: 'cefr_c1', label: 'CEFR C1' },
  ],
};

/**
 * Normalizes a BCP-47 browser/system locale (e.g. `vi-VN`, `zh-TW`, `es-419`, `fr-FR`) to one of
 * Inlay's supported UI locales, falling back to `'en'` when unsupported.
 */
export function normalizeUiLanguage(raw: string | undefined | null): NativeLang {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned) {
    return 'en';
  }
  const primary = cleaned.split(/[-_]/)[0] ?? '';
  switch (primary) {
    case 'en':
    case 'vi':
    case 'zh':
    case 'ja':
    case 'ko':
    case 'es':
      return primary;
    default:
      return 'en';
  }
}

/**
 * Detects the browser/OS UI language on first launch (`chrome.i18n.getUILanguage()` then
 * `navigator.language`), falling back to `'en'` when unsupported or unavailable.
 */
export function detectBrowserUiLanguage(explicitOverride?: string): NativeLang {
  if (explicitOverride !== undefined) {
    return normalizeUiLanguage(explicitOverride);
  }
  if (typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function') {
    return normalizeUiLanguage(chrome.i18n.getUILanguage());
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return normalizeUiLanguage(navigator.language);
  }
  return 'en';
}

export function isSupportedImmersionPair(sourceLang: SourceLang, targetLang: TargetLang): boolean {
  if ((sourceLang as string) === (targetLang as string)) {
    return false;
  }
  return IMMERSION_MATRIX[sourceLang].has(targetLang);
}

export function getProficiencyLevels(
  targetLang: TargetLang,
): readonly { value: ProficiencyLevel; label: string }[] {
  return LEVEL_SCALES[targetLang];
}

export function isValidLevelForTarget(level: ProficiencyLevel, targetLang: TargetLang): boolean {
  if (level === 'none' || level === 'beginner') {
    return true;
  }
  return LEVEL_SCALES[targetLang].some((item) => item.value === level);
}

/**
 * The level named in every provider's prompts and sent to Inlay Cloud. A beginner is described by the first exam band,
 * which every model and the server's level list already understand.
 */
export function levelForTranslation(
  targetLang: TargetLang,
  level: ProficiencyLevel,
): Exclude<ProficiencyLevel, 'beginner'> {
  if (level !== 'beginner') {
    return level;
  }
  const first = LEVEL_SCALES[targetLang][0]?.value;
  if (first === undefined || first === 'beginner') {
    throw new Error(`No first level band for ${targetLang}`);
  }
  return first;
}

export function defaultLevelForTarget(targetLang: TargetLang): ProficiencyLevel {
  switch (targetLang) {
    case 'zh':
      return 'hsk2';
    case 'ja':
      return 'jlpt_n4';
    case 'ko':
      return 'topik2';
    case 'es':
    case 'en':
      return 'cefr_a2';
    default:
      return 'none';
  }
}

export function hasReadingGuide(targetLang: TargetLang): boolean {
  return targetLang === 'zh' || targetLang === 'ja' || targetLang === 'ko';
}

export function defaultReadingModeForTarget(targetLang: TargetLang): PinyinMode {
  return targetLang === 'zh' || targetLang === 'ja' ? 'auto' : 'never';
}

export function targetLangShortTag(targetLang: TargetLang): string {
  switch (targetLang) {
    case 'zh':
      return 'ZH';
    case 'ja':
      return 'JA';
    case 'ko':
      return 'KO';
    case 'es':
      return 'ES';
    case 'en':
      return 'EN';
  }
}

export function speechLocaleForTarget(targetLang: TargetLang): string {
  switch (targetLang) {
    case 'zh':
      return 'zh-CN';
    case 'ja':
      return 'ja-JP';
    case 'ko':
      return 'ko-KR';
    case 'es':
      return 'es-ES';
    case 'en':
      return 'en-US';
  }
}
