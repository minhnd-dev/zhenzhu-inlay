// Lightweight Spanish plural + verb conjugation lemmatizer with high-frequency irregulars.

const IRREGULAR_SPANISH: Readonly<Record<string, string>> = {
  soy: 'ser', eres: 'ser', es: 'ser', somos: 'ser', son: 'ser',
  era: 'ser', eran: 'ser', fui: 'ser', fue: 'ser', fueron: 'ser',
  estoy: 'estar', está: 'estar', estamos: 'estar', están: 'estar', estaba: 'estar', estuvo: 'estar',
  tengo: 'tener', tienes: 'tener', tiene: 'tener', tenemos: 'tener', tienen: 'tener', tuvo: 'tener',
  hago: 'hacer', haces: 'hacer', hace: 'hacer', hacemos: 'hacer', hacen: 'hacer', hizo: 'hacer', hecho: 'hacer',
  voy: 'ir', vas: 'ir', va: 'ir', vamos: 'ir', van: 'ir', iba: 'ir',
  vengo: 'venir', viene: 'venir', vienen: 'venir', vino: 'venir',
  digo: 'decir', dices: 'decir', dice: 'decir', dicen: 'decir', dijo: 'decir', dicho: 'decir',
  puedo: 'poder', puedes: 'poder', puede: 'poder', podemos: 'poder', pueden: 'poder', pudo: 'poder',
  quiero: 'querer', quieres: 'querer', quiere: 'querer', queremos: 'querer', quieren: 'querer', quiso: 'querer',
  sé: 'saber', sabes: 'saber', sabe: 'saber', sabemos: 'saber', saben: 'saber', supo: 'saber',
  veo: 'ver', ves: 'ver', ve: 'ver', vemos: 'ver', ven: 'ver', vio: 'ver', visto: 'ver',
  doy: 'dar', das: 'dar', da: 'dar', damos: 'dar', dan: 'dar', dio: 'dar',
  salgo: 'salir', sale: 'salir', salen: 'salir',
  pongo: 'poner', pone: 'poner', ponen: 'poner', puso: 'poner', puesto: 'poner',
  hay: 'haber', había: 'haber', hubo: 'haber', han: 'haber',
  mejores: 'mejor',
};

const REGULAR_VERB_RULES: readonly [suffix: string, infinitives: readonly string[]][] = [
  ['ábamos', ['ar']],
  ['ieron', ['er', 'ir']],
  ['aron', ['ar']],
  ['aste', ['ar']],
  ['iste', ['er', 'ir']],
  ['ando', ['ar']],
  ['iendo', ['er', 'ir']],
  ['emos', ['ar', 'er']],
  ['amos', ['ar']],
  ['imos', ['ir']],
  ['aba', ['ar']],
  ['ían', ['er', 'ir']],
  ['ría', ['ar', 'er', 'ir']],
  ['an', ['ar']],
  ['en', ['er', 'ir']],
  ['as', ['ar']],
  ['es', ['er', 'ir']],
  ['ó', ['ar']],
  ['ió', ['er', 'ir']],
  ['a', ['ar']],
  ['e', ['er', 'ir']],
  ['o', ['ar', 'er', 'ir']],
];

/**
 * Resolves an inflected or plural Spanish word to its base dictionary lemma when found in
 * `dictionarySet` (case-insensitive check returning lowercase canonical form).
 */
export function resolveSpanishLemma(
  surface: string,
  dictionarySet?: ReadonlySet<string>,
): string {
  const lower = surface.trim().toLowerCase();
  if (!lower) return '';
  if (dictionarySet?.has(lower)) {
    return lower;
  }

  const candidates: string[] = [];
  if (IRREGULAR_SPANISH[lower]) {
    candidates.push(IRREGULAR_SPANISH[lower]);
  }

  // Feminine/plural noun/adjective inflections
  if (lower.endsWith('ces') && lower.length > 4) {
    candidates.push(`${lower.slice(0, -3)}z`);
  }
  if (lower.endsWith('es') && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
  }
  if (lower.endsWith('s') && lower.length > 2) {
    candidates.push(lower.slice(0, -1));
  }
  if (lower.endsWith('a') && lower.length > 3) {
    candidates.push(`${lower.slice(0, -1)}o`);
  }

  // Regular verb inflections
  for (const [suffix, infs] of REGULAR_VERB_RULES) {
    if (lower.length > suffix.length + 1 && lower.endsWith(suffix)) {
      const stem = lower.slice(0, -suffix.length);
      for (const inf of infs) {
        candidates.push(`${stem}${inf}`);
      }
    }
  }

  if (dictionarySet) {
    for (const cand of candidates) {
      if (dictionarySet.has(cand)) {
        return cand;
      }
    }
    return lower;
  }
  return candidates[0] ?? lower;
}
