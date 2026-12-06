// @ts-check
// Automated build-time quality gate for shipped v2 packs + compiled pack-manifest.json.
// Usage: node quality-gate.mjs <packs-dir> <manifest-path>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const [packsDir, manifestPath] = process.argv.slice(2);
if (!packsDir || !manifestPath) {
  throw new Error('Usage: node quality-gate.mjs <packs-dir> <manifest-path>');
}

const PACK_MAX_RAW_BYTES = 4_194_304;
const PACK_MAX_GZIP_BYTES = 1_048_576;

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

let failures = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    failures += 1;
  } else {
    console.log(`PASS: ${msg}`);
  }
}

function loadAndVerifyPack(key, filename) {
  const entry = manifest.packs?.[key];
  assert(Boolean(entry), `manifest contains ${key}`);
  const gzBuf = readFileSync(join(packsDir, filename));
  const rawBuf = gunzipSync(gzBuf);
  const sha = createHash('sha256').update(rawBuf).digest('hex');

  assert(gzBuf.length <= PACK_MAX_GZIP_BYTES, `${key} gz <= 1 MB (${gzBuf.length} bytes)`);
  assert(rawBuf.length <= PACK_MAX_RAW_BYTES, `${key} raw <= 4 MB (${rawBuf.length} bytes)`);
  assert(entry?.gzBytes === gzBuf.length, `${key} manifest gzBytes matches (${gzBuf.length})`);
  assert(entry?.rawBytes === rawBuf.length, `${key} manifest rawBytes matches (${rawBuf.length})`);
  assert(entry?.sha256 === sha, `${key} manifest sha256 matches`);

  return { json: JSON.parse(rawBuf.toString('utf8')), gzSize: gzBuf.length };
}

const { json: core, gzSize: coreGzSize } = loadAndVerifyPack('core-ja', 'core-ja.json.gz');
const { json: enToJa, gzSize: enToJaGzSize } = loadAndVerifyPack('en-to-ja', 'en-to-ja.json.gz');
const { json: jaToEn, gzSize: jaToEnGzSize } = loadAndVerifyPack('ja-to-en', 'ja-to-en.json.gz');

assert(
  manifest.packs['core-ja']?.itemCount === core.items.length,
  `core-ja itemCount matches (${core.items.length})`,
);
assert(
  manifest.packs['en-to-ja']?.itemCount === Object.keys(enToJa.entries).length,
  `en-to-ja itemCount matches (${Object.keys(enToJa.entries).length})`,
);
assert(
  manifest.packs['ja-to-en']?.itemCount === Object.keys(jaToEn.entries).length,
  `ja-to-en itemCount matches (${Object.keys(jaToEn.entries).length})`,
);

let invalidRevCounts = 0;
for (const senses of Object.values(jaToEn.entries)) {
  if (!Array.isArray(senses) || senses.length < 1 || senses.length > 8) {
    invalidRevCounts += 1;
  }
}
assert(invalidRevCounts === 0, `ja-to-en entries have 1..8 senses (invalid=${invalidRevCounts})`);

const HAS_KANJI_RE = /\p{Script=Han}/u;
const KANA_ONLY_RE = /^[\u3040-\u30ffー]+$/;
const items = core.items; // [lemma, reading, levelIdx, posStr, glossEn]

// 1. Invariants on core-ja
const affixes = items.filter(([lemma]) => /[～〜~]/.test(lemma));
assert(affixes.length === 0, `0 affixes in core-ja (found ${affixes.length})`);

const contaminatedReadings = items.filter(
  ([lemma, reading, , posStr]) =>
    reading &&
    (!KANA_ONLY_RE.test(reading) ||
      (reading.endsWith('する') && !lemma.endsWith('する') && !posStr.includes('v'))),
);
assert(
  contaminatedReadings.length === 0,
  `0 contaminated readings in core-ja (found ${contaminatedReadings.length})`,
);

const kanjiItems = items.filter(([lemma]) => HAS_KANJI_RE.test(lemma));
const kanjiWithReading = kanjiItems.filter(([, reading]) => reading.length > 0);
const readingPct = (100 * kanjiWithReading.length) / Math.max(1, kanjiItems.length);
assert(readingPct >= 99, `Kanji reading coverage >= 99% (${readingPct.toFixed(2)}%)`);
assert(items.length >= 7500, `core-ja has >= 7500 JLPT items (${items.length})`);

// 2. targetId bounds invariant & JLPT reachability
let outOfBoundsTargetIds = 0;
const reachable = new Set();
for (const val of Object.values(enToJa.entries)) {
  for (const s of val[1]) {
    for (const tid of s[2]) {
      if (!Number.isInteger(tid) || tid < 0 || tid >= items.length) {
        outOfBoundsTargetIds += 1;
      } else {
        reachable.add(tid);
      }
    }
  }
}
assert(outOfBoundsTargetIds === 0, `0 out-of-bounds targetIds in en-to-ja (found ${outOfBoundsTargetIds})`);

const combinedGzKb = (coreGzSize + enToJaGzSize) / 1024;
console.log(
  `Sizes: core-ja=${(coreGzSize / 1024).toFixed(1)} KB gz, en-to-ja=${(enToJaGzSize / 1024).toFixed(1)} KB gz, ` +
    `combined=${combinedGzKb.toFixed(1)} KB gz, ja-to-en=${(jaToEnGzSize / 1024).toFixed(1)} KB gz`,
);
assert(combinedGzKb < 600, `Combined core-ja + en-to-ja gzip < 600 KB (${combinedGzKb.toFixed(1)} KB)`);

let invalidLevelIdx = 0;
const bandTotal = new Array(core.levels.length).fill(0);
const bandReach = new Array(core.levels.length).fill(0);
for (let id = 0; id < items.length; id += 1) {
  const lv = items[id][2];
  if (!Number.isInteger(lv) || lv < 0 || lv >= core.levels.length) {
    invalidLevelIdx += 1;
    continue;
  }
  bandTotal[lv] += 1;
  if (reachable.has(id)) bandReach[lv] += 1;
}
assert(invalidLevelIdx === 0, `0 invalid levelIdx in core-ja (found ${invalidLevelIdx})`);
for (let i = 0; i < core.levels.length; i += 1) {
  console.log(`  ${core.levels[i]}: ${bandReach[i]}/${bandTotal[i]} (${((100 * bandReach[i]) / bandTotal[i]).toFixed(1)}%)`);
}
const totalReachPct = (100 * reachable.size) / items.length;
assert(totalReachPct >= 85, `Overall JLPT reachability >= 85% (${totalReachPct.toFixed(1)}%, ${reachable.size}/${items.length})`);

// Helper to inspect an English entry
function getSenses(en) {
  const row = enToJa.entries[en];
  if (!row) return { safe: false, senses: [], off: [] };
  return {
    safe: row[0] === 1,
    senses: row[1].map(([pos, gloss, tids, mask]) => ({
      pos,
      gloss,
      lemmas: tids.map((id) => items[id][0]),
      mask,
    })),
    off: row[2] ?? [],
  };
}
const allLemmas = (en) => getSenses(en).senses.flatMap((s) => s.lemmas);

// 3. Regression fixtures (all 13)
assert(!allLemmas('unimaginable').includes('考える'), 'unimaginable does NOT map to 考える');
assert(!allLemmas('unprecedented').includes('前例'), 'unprecedented does NOT map to 前例');
assert(!allLemmas('extensively').includes('範囲'), 'extensively does NOT map to 範囲');
assert(!allLemmas('alongside').includes('沿う'), 'alongside does NOT map to 沿う');
assert(!allLemmas('solar').includes('日'), 'solar does NOT map to 日');
assert(!getSenses('ambient').safe, 'ambient is NOT localSafe');
assert(!allLemmas('vagina').includes('女子'), 'vagina does NOT map to 女子');
assert(!allLemmas('laborer').includes('工夫'), 'laborer does NOT map to archaic 工夫');

const tourismSenses = getSenses('tourism').senses;
assert(
  tourismSenses.some((s) => s.lemmas.includes('観光') && s.lemmas.includes('旅行')),
  `tourism keeps BOTH 観光 and 旅行 in one sense (${JSON.stringify(tourismSenses.map((s) => s.lemmas))})`,
);

const dictSenses = getSenses('dictionary').senses;
assert(
  dictSenses.length === 1 && dictSenses[0].lemmas.includes('辞書') && dictSenses[0].lemmas.includes('辞典'),
  `dictionary has 1 matched sense with 辞書 and 辞典 (${JSON.stringify(dictSenses.map((s) => s.lemmas))})`,
);

const safeSenses = getSenses('safe').senses;
assert(
  safeSenses.some((s) => s.pos === 'a' && s.lemmas.includes('安全')) &&
    safeSenses.some((s) => s.pos === 'n' && s.lemmas.includes('金庫')),
  `safe has separate senses for 安全(a) and 金庫(n) (${JSON.stringify(safeSenses.map((s) => [s.pos, s.lemmas]))})`,
);

assert(enToJa.entries.his === undefined, 'function word "his" is absent from en-to-ja');

const revBank = (jaToEn.entries['銀行'] ?? []).map((x) => x[1]);
const revWeather = (jaToEn.entries['天気'] ?? []).map((x) => x[1]);
const revTourism = (jaToEn.entries['観光'] ?? []).map((x) => x[1]);
assert(
  revBank.includes('bank') && revWeather.includes('weather') && revTourism.includes('tourism'),
  'ja-to-en reverse index covers 銀行->bank, 天気->weather, 観光->tourism',
);

if (failures > 0) {
  console.error(`\nQUALITY GATE FAILED (${failures} failures)`);
  process.exit(1);
}
console.log('\nQUALITY GATE PASSED (all invariants & fixtures green)');
