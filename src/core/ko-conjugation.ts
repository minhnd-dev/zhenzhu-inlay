import { isKnownKoreanWord } from './ko-particles.js';

/**
 * Korean lexicons list verbs and adjectives in dictionary form ("먹다", to eat), but pages write
 * them conjugated ("먹어요", "먹었어요", "먹으면"). `koreanConjugatedForms` lists the common forms
 * so the matcher can look them up directly. It follows the regular rules and the irregular groups
 * (ㅂ, ㄷ, ㅅ, 르, 러) plus ㄹ-drop and 으-drop. ㅎ-irregular adjectives ("빨갛다") get no forms, and
 * rare endings are left out.
 *
 * The lexicons do not say whether a word is a verb, an adjective or a noun that happens to end in
 * 다 ("바다", sea), so every such trigger is conjugated as if it were a verb. Forms that do not
 * exist cost only memory; the matcher drops forms that could be read as another word.
 */

const SYLLABLE_FIRST = 0xac00;
const SYLLABLE_LAST = 0xd7a3;
const MEDIAL_COUNT = 21;
const FINAL_COUNT = 28;

const INITIAL = { nieun: 2, rieul: 5, siot: 9, hieut: 18 } as const;
const MEDIAL = {
  a: 0, ae: 1, ya: 2, yae: 3, eo: 4, e: 5, yeo: 6, o: 8, wa: 9, wae: 10, oe: 11, u: 13, wo: 14,
  eu: 18, i: 20,
} as const;
const FINAL = {
  none: 0, nieun: 4, digeut: 7, rieul: 8, bieup: 17, siot: 19, ssangsiot: 20, hieut: 27,
} as const;

interface Syllable {
  initial: number;
  medial: number;
  final: number;
}

function decompose(char: string): Syllable | undefined {
  const code = char.codePointAt(0);
  if (code === undefined || code < SYLLABLE_FIRST || code > SYLLABLE_LAST) return undefined;
  const offset = code - SYLLABLE_FIRST;
  return {
    initial: Math.floor(offset / (MEDIAL_COUNT * FINAL_COUNT)),
    medial: Math.floor(offset / FINAL_COUNT) % MEDIAL_COUNT,
    final: offset % FINAL_COUNT,
  };
}

function compose({ initial, medial, final }: Syllable): string {
  return String.fromCodePoint(SYLLABLE_FIRST + (initial * MEDIAL_COUNT + medial) * FINAL_COUNT + final);
}

/** A stem split into everything before its last syllable and that syllable. */
interface Stem {
  head: string;
  last: Syllable;
}

function splitStem(stem: string): Stem | undefined {
  const last = decompose(stem.slice(-1));
  return last ? { head: stem.slice(0, -1), last } : undefined;
}

function withLast(stem: Stem, change: Partial<Syllable>): string {
  return `${stem.head}${compose({ ...stem.last, ...change })}`;
}

/** `form` with `final` added to its last syllable, or undefined when that syllable has one. */
function attachFinal(form: string, final: number): string | undefined {
  const stem = splitStem(form);
  if (!stem || stem.last.final !== FINAL.none) return undefined;
  return withLast(stem, { final });
}

/** 아 after a stem whose last vowel is ㅏ, ㅑ or ㅗ; 어 after any other. */
function takesA(medial: number): boolean {
  return medial === MEDIAL.a || medial === MEDIAL.ya || medial === MEDIAL.o;
}

type ConjugationClass =
  | 'regular'
  | 'b_irregular'
  | 'd_irregular'
  | 's_irregular'
  | 'reu_irregular'
  | 'reo_irregular';

// Verbs and adjectives whose stem ends in ㅂ are mostly irregular ("춥다" -> "추워요"); these are
// regular ("입다" -> "입어요"). Matched by ending, so "갈아입다" counts as "입다".
const REGULAR_B = ['입다', '잡다', '좁다', '씹다', '업다', '뽑다', '접다', '집다', '굽다'];
// ㅂ-irregulars that take 와 instead of 워: "돕다" -> "도와요".
const B_WITH_WA = ['돕다', '곱다'];
// Stems ending in ㄷ or ㅅ are mostly regular ("받다", "웃다"); these are irregular.
const IRREGULAR_D = ['듣다', '걷다', '묻다', '싣다', '깨닫다', '붇다', '일컫다'];
const IRREGULAR_S = ['짓다', '낫다', '붓다', '잇다', '긋다', '젓다'];
// Words written alike with one regular and one irregular sense: "묻다" is both "to ask" (물어요)
// and "to bury" (묻어요), "굽다" both "to bake" (구워요) and "to bend" (굽어요).
const BOTH_REGULAR_AND_IRREGULAR = ['걷다', '묻다', '굽다'];
// Stems ending in 르 are irregular ("모르다" -> "몰라요") except these, which drop 으 ("따라요").
const REGULAR_REU = ['따르다', '치르다', '들르다', '우러르다'];
// 러-irregulars add 러 to the stem: "푸르다" -> "푸르러요". "이르다" is also "to be early" (일러요)
// and "누르다" also "to press" (눌러요), so those two get both sets of forms.
const REO_IRREGULAR = ['푸르다'];
const REO_AND_REU_IRREGULAR = ['이르다', '누르다'];
// Stems ending in ㅎ are ㅎ-irregular adjectives ("빨갛다" -> "빨개요"), which get no forms, except
// these regular verbs and adjectives.
const REGULAR_H = ['좋다', '놓다', '넣다', '낳다', '닿다', '쌓다'];

function endsWithAny(word: string, endings: readonly string[]): boolean {
  return endings.some((ending) => word.endsWith(ending));
}

function classesOf(dictionaryForm: string, stem: Stem): ConjugationClass[] {
  if (stem.last.final === FINAL.hieut && !endsWithAny(dictionaryForm, REGULAR_H)) return [];
  if (endsWithAny(dictionaryForm, REO_IRREGULAR)) return ['reo_irregular'];
  if (endsWithAny(dictionaryForm, REO_AND_REU_IRREGULAR)) return ['reu_irregular', 'reo_irregular'];
  const irregular = irregularClassOf(dictionaryForm, stem);
  if (irregular === undefined) return ['regular'];
  return endsWithAny(dictionaryForm, BOTH_REGULAR_AND_IRREGULAR) ? [irregular, 'regular'] : [irregular];
}

function irregularClassOf(dictionaryForm: string, stem: Stem): ConjugationClass | undefined {
  switch (stem.last.final) {
    case FINAL.bieup:
      return endsWithAny(dictionaryForm, REGULAR_B) && !endsWithAny(dictionaryForm, BOTH_REGULAR_AND_IRREGULAR)
        ? undefined
        : 'b_irregular';
    case FINAL.digeut:
      return endsWithAny(dictionaryForm, IRREGULAR_D) ? 'd_irregular' : undefined;
    case FINAL.siot:
      return endsWithAny(dictionaryForm, IRREGULAR_S) ? 's_irregular' : undefined;
    case FINAL.none: {
      const isReu = stem.last.initial === INITIAL.rieul && stem.last.medial === MEDIAL.eu;
      return isReu && stem.head.length > 0 && !endsWithAny(dictionaryForm, REGULAR_REU)
        ? 'reu_irregular'
        : undefined;
    }
    default:
      return undefined;
  }
}

// Endings added to the bare stem: "먹고", "먹지만", "먹겠어요".
// No "다가" ("먹다가"): it is also a noun ending in 다 plus the particle 가 ("바다가"), and the
// particle stripper already reads "먹다가" as "먹다" + "가".
const STEM_ENDINGS = ['고', '지', '지만', '게', '기', '죠', '지요', '겠다', '겠어요', '겠습니다', '던', '는', '는데', '는데요', '네요'];
// Endings that take 으 after a consonant: "먹으면", but "가면".
const EU_ENDINGS = ['면', '면서', '니까', '세요', '셨어요', '셨다', '십니다', '시고', '러', '려고', '려면'];
// Endings after the 아/어 form: "먹어요", "먹어서".
const A_EO_ENDINGS = ['', '요', '서', '서요', '도', '야', '야지', '라'];
// Endings after the past stem: "먹었어요", "먹었지만".
const PAST_ENDINGS = ['다', '어', '어요', '지만', '는데', '고', '습니다', '던', '네요', '죠', '으면'];
// Endings after the future modifier ㄹ ("먹을게요") and the past/adjective modifier ㄴ ("먹은").
const RIEUL_MODIFIER_ENDINGS = ['', '게요', '까요', '래요'];
const NIEUN_MODIFIER_ENDINGS = ['', '데', '데요'];

/** Whether ㄹ drops from a stem before `ending`: "만들다" + "는" is "만드는", + "세요" "만드세요". */
function dropsRieulBefore(ending: string): boolean {
  const first = decompose(ending.charAt(0));
  return first !== undefined && (first.initial === INITIAL.nieun || first.initial === INITIAL.siot);
}

/**
 * Common conjugated forms of a Korean verb or adjective given in dictionary form ("먹다"), without
 * the dictionary form itself. Forms of one syllable ("가", "봐") and forms that are another word on
 * the TOPIK lists ("가다" -> "가게", which is "shop") are left out, because they would match words
 * that are not this verb. Returns [] for anything that does not end in 다 after a Hangul stem.
 */
export function koreanConjugatedForms(dictionaryForm: string): string[] {
  if (!dictionaryForm.endsWith('다') || dictionaryForm.length < 2) return [];
  const stemText = dictionaryForm.slice(0, -1);
  const stem = splitStem(stemText);
  if (!stem) return [];

  const forms = new Set<string>();
  for (const conjugationClass of classesOf(dictionaryForm, stem)) {
    addFormsOfClass(dictionaryForm, stemText, stem, conjugationClass, forms);
  }
  return [...forms].filter((form) => form.length >= 2 && form !== dictionaryForm && !isKnownKoreanWord(form));
}

function addFormsOfClass(
  dictionaryForm: string,
  stemText: string,
  stem: Stem,
  conjugationClass: ConjugationClass,
  forms: Set<string>,
): void {
  const endsInRieul = stem.last.final === FINAL.rieul;
  const withoutRieul = endsInRieul ? withLast(stem, { final: FINAL.none }) : stemText;

  for (const ending of STEM_ENDINGS) {
    forms.add(`${endsInRieul && dropsRieulBefore(ending) ? withoutRieul : stemText}${ending}`);
  }

  // Formal polite: "먹습니다", "갑니다", "만듭니다".
  const formalStem = stem.last.final === FINAL.none || endsInRieul ? attachFinal(withoutRieul, FINAL.bieup) : undefined;
  for (const ending of ['니다', '니까']) {
    forms.add(formalStem ? `${formalStem}${ending}` : `${stemText}습${ending}`);
  }

  const euStem = euStemOf(stemText, stem, conjugationClass);
  for (const ending of EU_ENDINGS) {
    forms.add(`${endsInRieul && dropsRieulBefore(ending) ? withoutRieul : euStem}${ending}`);
  }
  // Modifiers: "먹을", "먹은"; "만들" keeps its ㄹ, "만든" drops it.
  const futureModifier = endsInRieul ? stemText : attachFinal(euStem, FINAL.rieul);
  const pastModifier = attachFinal(endsInRieul ? withoutRieul : euStem, FINAL.nieun);
  addWithEndings(futureModifier, RIEUL_MODIFIER_ENDINGS, forms);
  addWithEndings(pastModifier, NIEUN_MODIFIER_ENDINGS, forms);

  for (const aEo of aEoFormsOf(dictionaryForm, stemText, stem, conjugationClass)) {
    addWithEndings(aEo, A_EO_ENDINGS, forms);
    addWithEndings(attachFinal(aEo, FINAL.ssangsiot), PAST_ENDINGS, forms);
  }
}

function addWithEndings(base: string | undefined, endings: readonly string[], forms: Set<string>): void {
  if (base === undefined) return;
  for (const ending of endings) forms.add(`${base}${ending}`);
}

/** The stem that 으-endings attach to: "먹으" (+면), "가" (+면), "추우" (+면), "들으" (+면). */
function euStemOf(stemText: string, stem: Stem, conjugationClass: ConjugationClass): string {
  switch (conjugationClass) {
    case 'b_irregular':
      return `${withLast(stem, { final: FINAL.none })}우`;
    case 'd_irregular':
      return `${withLast(stem, { final: FINAL.rieul })}으`;
    case 's_irregular':
      return `${withLast(stem, { final: FINAL.none })}으`;
    case 'reu_irregular':
    case 'reo_irregular':
    case 'regular':
      return stem.last.final === FINAL.none || stem.last.final === FINAL.rieul ? stemText : `${stemText}으`;
  }
}

/** The 아/어 forms ("먹어", "봐", "해", "몰라", "추워"), which 요, 서 and the past tense build on. */
function aEoFormsOf(
  dictionaryForm: string,
  stemText: string,
  stem: Stem,
  conjugationClass: ConjugationClass,
): string[] {
  const { last } = stem;
  const vowelSuffix = takesA(last.medial) ? '아' : '어';
  switch (conjugationClass) {
    case 'b_irregular':
      return [`${withLast(stem, { final: FINAL.none })}${endsWithAny(dictionaryForm, B_WITH_WA) ? '와' : '워'}`];
    case 'd_irregular':
      return [`${withLast(stem, { final: FINAL.rieul })}${vowelSuffix}`];
    case 's_irregular':
      return [`${withLast(stem, { final: FINAL.none })}${vowelSuffix}`];
    case 'reu_irregular': {
      const before = splitStem(stem.head);
      if (!before || before.last.final !== FINAL.none) return [];
      return [`${withLast(before, { final: FINAL.rieul })}${takesA(before.last.medial) ? '라' : '러'}`];
    }
    case 'reo_irregular':
      return [`${stemText}러`];
    case 'regular':
      return last.final === FINAL.none ? openStemAEoForms(stemText, stem) : [`${stemText}${vowelSuffix}`];
  }
}

/** 아/어 forms of a stem ending in a vowel, where the vowels contract: "보" + "아" is "봐". */
function openStemAEoForms(stemText: string, stem: Stem): string[] {
  const { last } = stem;
  if (last.initial === INITIAL.hieut && last.medial === MEDIAL.a) {
    return [withLast(stem, { medial: MEDIAL.ae })]; // 하 -> 해
  }
  switch (last.medial) {
    case MEDIAL.a:
    case MEDIAL.ae:
    case MEDIAL.eo:
    case MEDIAL.e:
    case MEDIAL.yeo:
    case MEDIAL.yae:
      return [stemText]; // 가 -> 가, 보내 -> 보내
    case MEDIAL.o:
      return [withLast(stem, { medial: MEDIAL.wa }), `${stemText}아`]; // 보 -> 봐, 보아
    case MEDIAL.u:
      return [withLast(stem, { medial: MEDIAL.wo })]; // 주 -> 줘
    case MEDIAL.i:
      return [withLast(stem, { medial: MEDIAL.yeo })]; // 마시 -> 마셔
    case MEDIAL.oe:
      return [withLast(stem, { medial: MEDIAL.wae }), `${stemText}어`]; // 되 -> 돼, 되어
    case MEDIAL.eu: {
      // 으 drops and the vowel follows the syllable before: "바쁘" -> "바빠", "크" -> "커".
      const before = splitStem(stem.head);
      const medial = before && takesA(before.last.medial) ? MEDIAL.a : MEDIAL.eo;
      return [withLast(stem, { medial })];
    }
    default:
      return [`${stemText}${takesA(last.medial) ? '아' : '어'}`]; // 쉬 -> 쉬어
  }
}
