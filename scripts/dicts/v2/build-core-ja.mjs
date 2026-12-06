// Spike v2: builds core-ja.json(.gz) and ja-source2-senses.json from ja-levels.json + JMdict.
// Usage: node build-core-ja.mjs <ja-levels.json> <jmdict-eng.json> <out-dir>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const [levelsPath, jmdictPath, outDir] = process.argv.slice(2);
if (!levelsPath || !jmdictPath || !outDir) {
  throw new Error('Usage: node build-core-ja.mjs <ja-levels.json> <jmdict-eng.json> <out-dir>');
}

const LEVELS = ['jlpt_n5', 'jlpt_n4', 'jlpt_n3', 'jlpt_n2', 'jlpt_n1'];
const HAS_KANJI_RE = /\p{Script=Han}/u;
const HIRAGANA_ONLY_RE = /^[\u3041-\u3096\u309d-\u309fー]+$/;
const BAD_KANA_TAGS = new Set(['ok', 'ik', 'rk', 'sk', 'oK', 'iK', 'rK', 'sK']);

const JM_BAD_MISC = new Set([
  'arch',
  'obs',
  'dated',
  'vulg',
  'sl',
  'rare',
  'derog',
  'sens',
  'joc',
  'net-sl',
  'm-sl',
  'euph',
  'hist',
  'poet',
  'yoji',
  'quote',
  'proverb',
  'id',
  'abbr',
  'organization',
  'work',
  'company',
  'product',
  'person',
  'surname',
  'place',
  'given',
  'fict',
  'myth',
  'dei',
]);

function mapJmPos(posList) {
  const out = new Set();
  for (const p of posList) {
    if (p === 'pn' || p === 'ctr' || p === 'n' || p.startsWith('n-')) out.add('n');
    if (p === 'vk' || p === 'vz' || p.startsWith('v1') || p.startsWith('v5') || p.startsWith('vs')) {
      out.add('v');
    }
    if (p === 'adj-i' || p === 'adj-ix' || p === 'adj-na' || p === 'adj-no' || p === 'adj-f' || p === 'adj-pn' || p === 'adj-t') {
      out.add('a');
    }
    if (p === 'adv' || p === 'adv-to') out.add('r');
  }
  return [...out];
}

function cleanSenseList(entry) {
  const clean = [];
  for (const s of entry.sense) {
    if (s.misc.some((m) => JM_BAD_MISC.has(m))) continue;
    const pos = mapJmPos(s.partOfSpeech);
    const glosses = s.gloss
      .filter((g) => !g.type || g.type === 'literal')
      .map((g) => g.text.trim())
      .filter(Boolean);
    if (glosses.length > 0) {
      clean.push({ pos, glosses });
    }
  }
  return clean;
}

function normalizeLevelEntries(bands) {
  const lemmaToBandIdx = new Map();
  for (let bandIdx = 0; bandIdx < LEVELS.length; bandIdx += 1) {
    const band = LEVELS[bandIdx];
    for (const raw of bands[band] ?? []) {
      if (raw.includes('～') || raw.includes('〜') || raw.includes('~')) continue;
      for (let part of raw.split(/[;、]\s*/)) {
        part = part.replace(/\s*\([^)]*\)\s*/g, '').trim();
        if (!part) continue;
        if (!lemmaToBandIdx.has(part)) {
          lemmaToBandIdx.set(part, bandIdx);
        }
      }
    }
  }
  return lemmaToBandIdx;
}

function scoreCandidate(entry, lemma, isKanji) {
  let score = 0;
  const forms = isKanji ? entry.kanji : entry.kana;
  const match = forms.find((f) => f.text === lemma);
  if (!match) return -1;
  if (match.common) score += 100;
  if (!match.tags.some((t) => BAD_KANA_TAGS.has(t))) score += 20;
  if (entry.kana.some((k) => k.common)) score += 10;
  const clean = cleanSenseList(entry);
  if (clean.length > 0) score += 50;
  if (isKanji) {
    // Prefer entry where lemma is the primary kanji form
    if (entry.kanji[0]?.text === lemma) score += 5;
  } else {
    // Prefer uk ("usually kana") or kana-only entries when JLPT lemma is kana
    const hasUk = entry.sense.some((s) => s.misc.includes('uk'));
    if (entry.kanji.length === 0 || hasUk) score += 15;
  }
  return score;
}

function pickReading(entry, lemma) {
  if (!HAS_KANJI_RE.test(lemma)) {
    return '';
  }
  const candidates = entry.kana.filter(
    (k) => k.appliesToKanji.includes('*') || k.appliesToKanji.includes(lemma),
  );
  const pool = candidates.length > 0 ? candidates : entry.kana;
  const ranked = [...pool].sort((a, b) => {
    const sa =
      (a.common ? 100 : 0) +
      (a.tags.some((t) => BAD_KANA_TAGS.has(t)) ? -50 : 20) +
      (HIRAGANA_ONLY_RE.test(a.text) ? 10 : 0);
    const sb =
      (b.common ? 100 : 0) +
      (b.tags.some((t) => BAD_KANA_TAGS.has(t)) ? -50 : 20) +
      (HIRAGANA_ONLY_RE.test(b.text) ? 10 : 0);
    return sb - sa;
  });
  return ranked[0]?.text ?? '';
}

const bands = JSON.parse(readFileSync(levelsPath, 'utf8'));
const jmdict = JSON.parse(readFileSync(jmdictPath, 'utf8'));

const byKanji = new Map();
const byKana = new Map();
const byVsStem = new Map();
for (const w of jmdict.words) {
  for (const k of w.kanji) {
    const arr = byKanji.get(k.text);
    if (arr) arr.push(w);
    else byKanji.set(k.text, [w]);
  }
  for (const r of w.kana) {
    const arr = byKana.get(r.text);
    if (arr) arr.push(w);
    else byKana.set(r.text, [w]);
  }
  if (w.sense.some((s) => s.partOfSpeech.some((p) => p.startsWith('vs')))) {
    for (const k of w.kanji) {
      const arr = byVsStem.get(k.text);
      if (arr) arr.push(w);
      else byVsStem.set(k.text, [w]);
    }
    for (const r of w.kana) {
      const arr = byVsStem.get(r.text);
      if (arr) arr.push(w);
      else byVsStem.set(r.text, [w]);
    }
  }
}

const lemmaToBandIdx = normalizeLevelEntries(bands);
const coreRecords = [];
const missing = [];

for (const [lemma, levelIdx] of lemmaToBandIdx) {
  const isKanji = HAS_KANJI_RE.test(lemma);
  let candidates = (isKanji ? byKanji.get(lemma) : byKana.get(lemma)) ?? [];
  let matchForm = lemma;
  let suruSuffix = false;

  if (candidates.length === 0 && lemma.endsWith('する') && lemma.length > 2) {
    const stem = lemma.slice(0, -2);
    candidates = byVsStem.get(stem) ?? [];
    matchForm = stem;
    suruSuffix = true;
  }
  if (candidates.length === 0) {
    missing.push(`${LEVELS[levelIdx]}:${lemma}`);
    continue;
  }

  const scored = candidates
    .map((entry) => ({
      entry,
      score: scoreCandidate(entry, matchForm, HAS_KANJI_RE.test(matchForm)),
    }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0].entry;
  let reading = pickReading(best, matchForm);
  if (suruSuffix && reading) reading += 'する';

  // Aggregate clean senses across best entry (and any co-equal common entry with same reading)
  const cleanSenses = [];
  const posSet = new Set();
  const isCommon = scored[0].score >= 100;
  for (const { entry, score } of scored) {
    if (entry !== best && (score < 100 || pickReading(entry, matchForm) !== (suruSuffix ? reading.slice(0, -2) : reading))) {
      continue;
    }
    for (const s of cleanSenseList(entry)) {
      const effectivePos = suruSuffix ? ['v'] : s.pos;
      for (const p of effectivePos) posSet.add(p);
      cleanSenses.push({ pos: effectivePos, glosses: s.glosses });
    }
  }
  if (cleanSenses.length === 0) {
    // Fallback if every sense was tagged (rare): keep raw first sense POS + gloss
    const s0 = best.sense[0];
    if (!s0) continue;
    const effectivePos = suruSuffix ? ['v'] : mapJmPos(s0.partOfSpeech);
    for (const p of effectivePos) posSet.add(p);
    cleanSenses.push({ pos: effectivePos, glosses: s0.gloss.map((g) => g.text).slice(0, 3) });
  }

  const glossEn = (cleanSenses[0]?.glosses.slice(0, 2).join(' / ') ?? '').slice(0, 60);
  const posStr = [...posSet].sort().join('');
  coreRecords.push({
    lemma,
    reading,
    levelIdx,
    posStr,
    glossEn,
    common: isCommon,
    senses: cleanSenses,
  });
}

coreRecords.sort((a, b) => a.levelIdx - b.levelIdx || a.lemma.localeCompare(b.lemma, 'ja'));

const coreOut = {
  v: 2,
  lang: 'ja',
  levels: LEVELS,
  items: coreRecords.map((r) => [r.lemma, r.reading, r.levelIdx, r.posStr, r.glossEn]),
};
const source2Out = coreRecords.map((r) => ({
  lemma: r.lemma,
  pos: [...r.posStr],
  common: r.common,
  senses: r.senses,
}));

const coreJson = JSON.stringify(coreOut);
const coreGz = gzipSync(coreJson);
writeFileSync(join(outDir, 'core-ja.json'), coreJson);
writeFileSync(join(outDir, 'core-ja.json.gz'), coreGz);
writeFileSync(join(outDir, 'ja-source2-senses.json'), JSON.stringify(source2Out));

// Measure size if all JMdict common:true non-JLPT words were also included (levelIdx = -1)
const seenLemmas = new Set(coreRecords.map((r) => r.lemma));
const extraCommon = [];
for (const w of jmdict.words) {
  const k = w.kanji.find((x) => x.common);
  const r = w.kana.find((x) => x.common);
  const lemma = k?.text ?? r?.text;
  if (!lemma || seenLemmas.has(lemma)) continue;
  const clean = cleanSenseList(w);
  if (clean.length === 0) continue;
  seenLemmas.add(lemma);
  const reading = k ? pickReading(w, lemma) : '';
  const posStr = [...new Set(clean.flatMap((s) => s.pos))].sort().join('');
  const glossEn = clean[0].glosses.slice(0, 2).join(' / ').slice(0, 60);
  extraCommon.push([lemma, reading, -1, posStr, glossEn]);
}
const combinedWithCommonGz = gzipSync(JSON.stringify({ ...coreOut, items: [...coreOut.items, ...extraCommon] }));

const kanjiCount = coreRecords.filter((r) => HAS_KANJI_RE.test(r.lemma)).length;
const kanjiWithReading = coreRecords.filter((r) => HAS_KANJI_RE.test(r.lemma) && r.reading.length > 0).length;
console.log(
  `[core-ja] items=${coreRecords.length} (missing=${missing.length}), ` +
    `kanjiReading=${kanjiWithReading}/${kanjiCount} (${((100 * kanjiWithReading) / kanjiCount).toFixed(2)}%), ` +
    `raw=${(coreJson.length / 1024).toFixed(1)} KB, gz=${(coreGz.length / 1024).toFixed(1)} KB`,
);
console.log(
  `[core-ja + common] extraCommon=${extraCommon.length}, total=${coreRecords.length + extraCommon.length}, ` +
    `combined gz=${(combinedWithCommonGz.length / 1024).toFixed(1)} KB`,
);
if (missing.length > 0) console.log('[core-ja] missing sample:', missing.slice(0, 15));
