import koLevels from '../shared/data/ko-levels.json';

/**
 * Korean writes particles (조사) onto the noun: "학교에" is "학교" (school) + "에" (at). A Korean
 * lexicon trigger is the bare noun, so the matcher also tries the word with its particles removed
 * and replaces only the noun, keeping the particle.
 */

/** What the syllable before a particle must end with; Korean picks the particle form by it. */
type Attachment = 'any' | 'consonant' | 'vowel' | 'vowel_or_rieul';

const PARTICLES: readonly (readonly [particle: string, attachment: Attachment])[] = [
  ['에게서', 'any'], ['한테서', 'any'], ['에서', 'any'], ['에게', 'any'], ['한테', 'any'],
  ['께서', 'any'], ['까지', 'any'], ['부터', 'any'], ['처럼', 'any'], ['보다', 'any'],
  ['마다', 'any'], ['하고', 'any'], ['밖에', 'any'], ['조차', 'any'], ['에', 'any'],
  ['께', 'any'], ['의', 'any'], ['도', 'any'], ['만', 'any'],
  ['으로서', 'consonant'], ['으로써', 'consonant'], ['으로', 'consonant'], ['이랑', 'consonant'],
  ['이나', 'consonant'], ['을', 'consonant'], ['이', 'consonant'], ['은', 'consonant'],
  ['과', 'consonant'],
  ['로서', 'vowel_or_rieul'], ['로써', 'vowel_or_rieul'], ['로', 'vowel_or_rieul'],
  ['를', 'vowel'], ['가', 'vowel'], ['는', 'vowel'], ['와', 'vowel'], ['랑', 'vowel'],
  ['나', 'vowel'],
];

// A word ends in one particle: "집으로" is "집" + "으로", not "집으" + "로".
const PARTICLES_LONGEST_FIRST = [...PARTICLES].sort((a, b) => b[0].length - a[0].length);

// "학교에서는" stacks two particles: "에서" (at) + "는" (topic).
const MAX_STACKED_PARTICLES = 2;

const HANGUL_SYLLABLE_FIRST = 0xac00;
const HANGUL_SYLLABLE_LAST = 0xd7a3;
const FINAL_CONSONANT_COUNT = 28;
const FINAL_RIEUL = 8;

/**
 * Korean words that end like a particle but are whole words, such as "회의" (meeting, not "회" +
 * "의") or "포도" (grape, not "포" + "도"). Any word on the TOPIK lists is left whole.
 */
const KNOWN_KOREAN_WORDS: ReadonlySet<string> = new Set(Object.values(koLevels).flat());

/** Whether `word` is on the TOPIK word lists. */
export function isKnownKoreanWord(word: string): boolean {
  return KNOWN_KOREAN_WORDS.has(word);
}

/** The final consonant index of a Hangul syllable (0 = none), or undefined for other characters. */
function finalConsonantOf(syllable: string): number | undefined {
  const code = syllable.codePointAt(0);
  if (code === undefined || code < HANGUL_SYLLABLE_FIRST || code > HANGUL_SYLLABLE_LAST) {
    return undefined;
  }
  return (code - HANGUL_SYLLABLE_FIRST) % FINAL_CONSONANT_COUNT;
}

function attaches(attachment: Attachment, stem: string): boolean {
  const final = finalConsonantOf(stem.slice(-1));
  if (final === undefined) return false;
  switch (attachment) {
    case 'any':
      return true;
    case 'consonant':
      return final !== 0;
    case 'vowel':
      return final === 0;
    case 'vowel_or_rieul':
      return final === 0 || final === FINAL_RIEUL;
  }
}

/**
 * The nouns `word` can be once particles are removed, least stripped first: "학교에서는" gives
 * ["학교에서", "학교"]. A particle is removed only when its form fits the syllable before it, so
 * "나이" (age) is not read as "나" + "이". A word on the TOPIK lists is never split further, whether
 * it is `word` itself or a stem.
 */
export function koreanNounStems(word: string): string[] {
  if (KNOWN_KOREAN_WORDS.has(word)) return [];
  const stems: string[] = [];
  let form = word;
  for (let depth = 0; depth < MAX_STACKED_PARTICLES; depth += 1) {
    const stem = removeLastParticle(form);
    if (stem === undefined) break;
    stems.push(stem);
    // "회의에서" is "회의" + "에서"; "회의" itself is a word, not "회" + "의".
    if (KNOWN_KOREAN_WORDS.has(stem)) break;
    form = stem;
  }
  return stems;
}

/** `form` without its longest particle that fits, or undefined when it ends in none. */
function removeLastParticle(form: string): string | undefined {
  for (const [particle, attachment] of PARTICLES_LONGEST_FIRST) {
    if (!form.endsWith(particle) || form.length <= particle.length) continue;
    const stem = form.slice(0, -particle.length);
    if (attaches(attachment, stem)) return stem;
  }
  return undefined;
}
