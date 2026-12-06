import { describe, expect, it } from 'vitest';
import { koreanNounStems } from './ko-particles.js';

describe('koreanNounStems', () => {
  it.each([
    ['학교에', ['학교']],
    ['책을', ['책']],
    ['친구를', ['친구']],
    ['도서관에서', ['도서관']],
    ['학교에서는', ['학교에서', '학교']],
    ['집으로', ['집']],
    ['서울로', ['서울']], // "로" also follows a final ㄹ
  ])('removes the particles of %j', (word, expected) => {
    // Order matters: the matcher takes the first stem that is a trigger.
    expect(koreanNounStems(word)).toEqual(expected);
  });

  it.each([
    ['나이', '나'], // "이" after a vowel would be "가": this is the noun "age"
    ['책를', '책'], // "를" never follows a final consonant
    ['집로', '집'], // "로" after a final consonant other than ㄹ would be "으로"
  ])('keeps %j whole when the particle form does not fit', (word, wrongStem) => {
    expect(koreanNounStems(word)).not.toContain(wrongStem);
  });

  it('leaves a TOPIK word whole even when it ends like a particle', () => {
    // "회의" (meeting) is not "회" + the particle "의".
    expect(koreanNounStems('회의')).toEqual([]);
  });

  it('does not split a TOPIK word left after removing a particle', () => {
    expect(koreanNounStems('회의에서')).toEqual(['회의']);
  });

  it('ignores words that are not Hangul', () => {
    expect(koreanNounStems('hello')).toEqual([]);
  });
});
