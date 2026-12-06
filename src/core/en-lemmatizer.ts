// Lightweight English plural, comparative, and verb conjugation lemmatizer with irregulars.

const IRREGULAR_PAIRS: readonly (readonly [string, string | readonly string[]])[] = [
  ['am', 'be'], ['is', 'be'], ['are', 'be'], ['was', 'be'], ['were', 'be'], ['been', 'be'], ['being', 'be'],
  ['has', 'have'], ['had', 'have'], ['having', 'have'],
  ['does', 'do'], ['did', 'do'], ['done', 'do'], ['doing', 'do'],
  ['goes', 'go'], ['went', 'go'], ['gone', 'go'],
  ['says', 'say'], ['said', 'say'],
  ['sees', 'see'], ['saw', 'see'], ['seen', 'see'],
  ['comes', 'come'], ['came', 'come'],
  ['takes', 'take'], ['took', 'take'], ['taken', 'take'],
  ['makes', 'make'], ['made', 'make'],
  ['gives', 'give'], ['gave', 'give'], ['given', 'give'],
  ['gets', 'get'], ['got', 'get'], ['gotten', 'get'],
  ['knows', 'know'], ['knew', 'know'], ['known', 'know'],
  ['thinks', 'think'], ['thought', 'think'],
  ['writes', 'write'], ['wrote', 'write'], ['written', 'write'],
  ['reads', 'read'], ['speaks', 'speak'], ['spoke', 'speak'], ['spoken', 'speak'],
  ['eats', 'eat'], ['ate', 'eat'], ['eaten', 'eat'],
  ['drinks', 'drink'], ['drank', 'drink'], ['drunk', 'drink'],
  ['buys', 'buy'], ['bought', 'buy'],
  ['brings', 'bring'], ['brought', 'bring'],
  ['teaches', 'teach'], ['taught', 'teach'],
  ['learns', 'learn'], ['learnt', 'learn'],
  ['finds', 'find'], ['found', 'find'],
  ['feels', 'feel'], ['felt', 'feel'],
  ['runs', 'run'], ['run', 'run'],
  ['leaves', ['leave', 'leaf']], ['left', 'leave'],
  ['meets', 'meet'], ['met', 'meet'],
  ['keeps', 'keep'], ['kept', 'keep'],
  ['sleeps', 'sleep'], ['slept', 'sleep'],
  ['sold', 'sell'], ['paid', 'pay'], ['sent', 'send'], ['spent', 'spend'], ['built', 'build'],
  ['broke', 'break'], ['broken', 'break'], ['drove', 'drive'], ['driven', 'drive'],
  ['chose', 'choose'], ['chosen', 'choose'], ['understood', 'understand'],
  ['swam', 'swim'], ['swum', 'swim'], ['flew', 'fly'], ['flown', 'fly'],
  ['grew', 'grow'], ['grown', 'grow'], ['drew', 'draw'], ['drawn', 'draw'],
  ['threw', 'throw'], ['thrown', 'throw'], ['fell', 'fall'], ['fallen', 'fall'],
  ['held', 'hold'], ['told', 'tell'], ['lost', 'lose'], ['won', 'win'],
  ['stood', 'stand'], ['sat', 'sit'], ['began', 'begin'], ['begun', 'begin'],
  ['sang', 'sing'], ['sung', 'sing'], ['rang', 'ring'], ['rung', 'ring'],
  ['wore', 'wear'], ['worn', 'wear'], ['stole', 'steal'], ['stolen', 'steal'],
  ['caught', 'catch'], ['fought', 'fight'], ['cut', 'cut'], ['put', 'put'],
  ['heard', 'hear'], ['meant', 'mean'], ['led', 'lead'], ['fed', 'feed'],
  ['rose', 'rise'], ['risen', 'rise'], ['forgot', 'forget'], ['forgotten', 'forget'],
  ['forgave', 'forgive'], ['forgiven', 'forgive'], ['hid', 'hide'], ['hidden', 'hide'],
  ['bit', 'bite'], ['bitten', 'bite'], ['shook', 'shake'], ['shaken', 'shake'],
  ['woke', 'wake'], ['woken', 'wake'],
  ['children', 'child'], ['men', 'man'], ['women', 'woman'], ['people', 'person'],
  ['feet', 'foot'], ['teeth', 'tooth'], ['mice', 'mouse'], ['geese', 'goose'],
  ['knives', 'knife'], ['wives', 'wife'], ['lives', 'life'], ['wolves', 'wolf'],
  ['halves', 'half'], ['shelves', 'shelf'], ['thieves', 'thief'], ['loaves', 'loaf'], ['calves', 'calf'],
  ['oxen', 'ox'], ['cacti', 'cactus'], ['fungi', 'fungus'], ['nuclei', 'nucleus'],
  ['analyses', 'analysis'], ['crises', 'crisis'], ['theses', 'thesis'],
  ['phenomena', 'phenomenon'], ['criteria', 'criterion'],
  ['better', 'good'], ['best', 'good'], ['worse', 'bad'], ['worst', 'bad'],
];

const IRREGULAR_ENGLISH = new Map<string, readonly string[]>(
  IRREGULAR_PAIRS.map(([k, v]) => [k, typeof v === 'string' ? [v] : v]),
);

/**
 * Resolves an inflected English word to its base dictionary lemma when present in `dictionarySet`.
 */
export function resolveEnglishLemma(
  surface: string,
  dictionarySet?: ReadonlySet<string>,
): string {
  const lower = surface.trim().toLowerCase();
  if (!lower) return '';
  if (dictionarySet?.has(lower)) {
    return lower;
  }

  // Known irregular forms must not fall through into regular -s/-es stripping (e.g. does -> doe).
  const irregularTargets = IRREGULAR_ENGLISH.get(lower);
  if (irregularTargets) {
    if (dictionarySet) {
      for (const target of irregularTargets) {
        if (dictionarySet.has(target)) {
          return target;
        }
      }
      return lower;
    }
    return irregularTargets[0] ?? lower;
  }

  const candidates: string[] = [];
  if (lower.endsWith('ies') && lower.length > 4) {
    candidates.push(`${lower.slice(0, -3)}y`);
  }
  if (lower.endsWith('ied') && lower.length > 4) {
    candidates.push(`${lower.slice(0, -3)}y`);
  }
  if (lower.endsWith('ves') && lower.length > 4) {
    candidates.push(`${lower.slice(0, -3)}f`, `${lower.slice(0, -3)}fe`);
  }
  if (lower.endsWith('es') && lower.length > 3) {
    candidates.push(lower.slice(0, -2), lower.slice(0, -1));
  }
  if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 3) {
    candidates.push(lower.slice(0, -1));
  }
  if (lower.endsWith('ed') && lower.length > 4) {
    const stem = lower.slice(0, -2);
    candidates.push(stem, `${stem}e`);
    if (stem.length >= 3 && stem.at(-1) === stem.at(-2)) {
      candidates.push(stem.slice(0, -1));
    }
  }
  if (lower.endsWith('ing') && lower.length > 5) {
    const stem = lower.slice(0, -3);
    candidates.push(stem, `${stem}e`);
    if (stem.length >= 3 && stem.at(-1) === stem.at(-2)) {
      candidates.push(stem.slice(0, -1));
    }
  }
  if (lower.endsWith('er') && lower.length > 4) {
    candidates.push(lower.slice(0, -2), `${lower.slice(0, -2)}e`);
  }
  if (lower.endsWith('est') && lower.length > 5) {
    candidates.push(lower.slice(0, -3), `${lower.slice(0, -3)}e`);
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
