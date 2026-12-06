// Lightweight Korean eojeol (noun particle + verb/adjective conjugation) lemmatizer.

const HANGUL_WORD_RE = /^[\uac00-\ud7af]+$/;

const NOUN_PARTICLES: readonly string[] = [
  '에서부터',
  '으로부터',
  '에게서',
  '한테서',
  '까지는',
  '에서도',
  '에서만',
  '으로는',
  '로는',
  '에서는',
  '께서',
  '에서',
  '으로',
  '에게',
  '한테',
  '까지',
  '부터',
  '처럼',
  '보다',
  '이다',
  '입니다',
  '이에요',
  '예요',
  '이랑',
  '랑',
  '하고',
  '과',
  '와',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '의',
  '로',
  '도',
  '만',
];

const VERB_ENDINGS: readonly string[] = [
  '았습니다',
  '었습니다',
  '했습니다',
  '겠습니다',
  '습니다',
  'ㅂ니다',
  '었어요',
  '았어요',
  '했어요',
  '겠어요',
  '세요',
  '아요',
  '어요',
  '해요',
  '었다',
  '았다',
  '했다',
  '겠다',
  '는데',
  '지만',
  '니까',
  '으면',
  '면',
  '고',
  '서',
  '다',
];

/**
 * Generates candidate Korean dictionary lemmas from an inflected surface form
 * (e.g. `커피를` → `커피`, `먹었습니다` → `먹다`, `공부해요` → `공부하다`).
 */
export function resolveKoreanLemma(
  surface: string,
  dictionarySet?: ReadonlySet<string>,
): string {
  const trimmed = surface.trim();
  if (!trimmed) return '';
  if (dictionarySet?.has(trimmed)) {
    return trimmed;
  }
  if (!HANGUL_WORD_RE.test(trimmed)) {
    return trimmed;
  }

  const candidates: string[] = [];

  // 1. Noun + postposition particles
  for (const suffix of NOUN_PARTICLES) {
    if (trimmed.length > suffix.length && trimmed.endsWith(suffix)) {
      candidates.push(trimmed.slice(0, -suffix.length));
    }
  }

  // 2. 해요 / 했어요 / 했다 → stem + 하다
  for (const haSuffix of ['했습니다', '했어요', '했다', '해요', '하고', '하면', '하는', '한']) {
    if (trimmed.length > haSuffix.length && trimmed.endsWith(haSuffix)) {
      candidates.push(`${trimmed.slice(0, -haSuffix.length)}하다`);
    }
  }

  // 3. Regular verb/adjective endings → stem + 다
  for (const ending of VERB_ENDINGS) {
    if (trimmed.length > ending.length && trimmed.endsWith(ending)) {
      const stem = trimmed.slice(0, -ending.length);
      candidates.push(`${stem}다`);
      candidates.push(stem);
    }
  }

  // 4. Contractions like 봤어요 → 보다, 갔습니다/갔어요 → 가다, 마셨어요 → 마시다
  if (trimmed.endsWith('셨어요') || trimmed.endsWith('셨습니다')) {
    const idx = trimmed.lastIndexOf('셨');
    if (idx > 0) {
      candidates.push(`${trimmed.slice(0, idx)}시다`);
    }
  }
  const pastContractions: readonly [string, string][] = [
    ['갔습니다', '가다'],
    ['갔어요', '가다'],
    ['갔다', '가다'],
    ['왔습니다', '오다'],
    ['왔어요', '오다'],
    ['왔다', '오다'],
  ];
  for (const [ending, base] of pastContractions) {
    if (trimmed.endsWith(ending)) {
      candidates.push(`${trimmed.slice(0, -ending.length)}${base}`);
    }
  }

  if (dictionarySet) {
    for (const cand of candidates) {
      if (cand && dictionarySet.has(cand)) {
        return cand;
      }
    }
    return trimmed;
  }

  return candidates[0] ?? trimmed;
}
