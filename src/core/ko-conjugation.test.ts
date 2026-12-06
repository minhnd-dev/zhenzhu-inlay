import { describe, expect, it } from 'vitest';
import { koreanConjugatedForms } from './ko-conjugation.js';

describe('koreanConjugatedForms', () => {
  it.each([
    ['먹다', ['먹어요', '먹었어요', '먹고', '먹습니다', '먹으면', '먹은', '먹을', '먹는', '먹을게요', '먹으세요', '먹어서']],
    ['공부하다', ['공부해요', '공부했어요', '공부합니다', '공부하세요', '공부할', '공부하는', '공부해서']],
    ['마시다', ['마셔요', '마셨어요', '마십니다', '마시고', '마신', '마실']],
    ['보다', ['봐요', '봤어요', '보아요', '봅니다']],
    ['배우다', ['배워요', '배웠어요']],
    ['되다', ['돼요', '되어요', '됐어요']],
    ['쓰다', ['써요', '썼어요', '쓰면', '쓰고']],
    ['바쁘다', ['바빠요', '바빴어요']],
    ['예쁘다', ['예뻐요']],
    ['모르다', ['몰라요', '몰랐어요', '모르면', '모른']],
    ['부르다', ['불러요']],
    ['따르다', ['따라요']],
    ['만들다', ['만들어요', '만드세요', '만든', '만듭니다', '만드는', '만들면', '만들고', '만들게요']],
    ['살다', ['살아요', '삽니다', '사는', '살면']],
    ['춥다', ['추워요', '추웠어요', '추우면', '추운', '춥습니다']],
    ['돕다', ['도와요', '도우면', '도왔어요']],
    ['입다', ['입어요', '입으면', '입었어요']],
    ['듣다', ['들어요', '들었어요', '들으면', '듣고', '들은']],
    ['받다', ['받아요', '받으면']],
    ['짓다', ['지어요', '지으면', '짓고']],
    ['웃다', ['웃어요', '웃으면']],
    ['묻다', ['물어요', '묻어요']],
  ])('conjugates %s', (dictionaryForm, expected) => {
    expect(koreanConjugatedForms(dictionaryForm)).toEqual(expect.arrayContaining(expected));
  });

  it('conjugates 러-irregulars and gives ㅎ-irregular adjectives no forms', () => {
    expect(koreanConjugatedForms('푸르다')).toEqual(expect.arrayContaining(['푸르러요', '푸르렀어요']));
    expect(koreanConjugatedForms('푸르다')).not.toContain('풀러요');
    expect(koreanConjugatedForms('이르다')).toEqual(expect.arrayContaining(['일러요', '이르러요']));
    expect(koreanConjugatedForms('빨갛다')).toEqual([]);
    expect(koreanConjugatedForms('좋다')).toEqual(expect.arrayContaining(['좋아요', '좋았어요']));
  });

  it('does not apply an irregular rule to a regular verb', () => {
    expect(koreanConjugatedForms('입다')).not.toContain('이워요');
    expect(koreanConjugatedForms('받다')).not.toContain('발아요');
    expect(koreanConjugatedForms('웃다')).not.toContain('우어요');
    expect(koreanConjugatedForms('따르다')).not.toContain('딸라요');
  });

  it('leaves out one-syllable forms and forms that are other words', () => {
    const forms = koreanConjugatedForms('가다');
    expect(forms).toEqual(expect.arrayContaining(['가서', '갔어요', '갑니다']));
    expect(forms).not.toContain('가');
    // "가게" is "shop", "가지" "branch". "가요" is also "pop song", so it is left out too: a missed
    // replacement is better than a wrong one.
    expect(forms).not.toContain('가게');
    expect(forms).not.toContain('가지');
    expect(forms).not.toContain('가요');
  });

  it('returns nothing for words that are not in dictionary form', () => {
    expect(koreanConjugatedForms('학교')).toEqual([]);
    expect(koreanConjugatedForms('다')).toEqual([]);
    expect(koreanConjugatedForms('abc다')).toEqual([]);
  });
});
