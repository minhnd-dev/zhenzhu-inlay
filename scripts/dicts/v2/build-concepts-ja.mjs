// @ts-check
// Production v2 builder: builds Concept Hub (concepts-ja.jsonl) and compact directional packs
// (core-ja.json.gz, en-to-ja.json.gz, ja-to-en.json.gz) + compiled pack-manifest.json.
// Usage: node build-concepts-ja.mjs <en-entries.jsonl> <core-ja.json> <ja-source2-senses.json> <oewn.xml.gz> <work-dir> [<packs-dir> <manifest-path>]
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, gzipSync } from 'node:zlib';

const [entriesPath, corePath, source2Path, oewnPath, workDir, packsDirArg, manifestPathArg] = process.argv.slice(2);
if (!entriesPath || !corePath || !source2Path || !oewnPath || !workDir) {
  throw new Error(
    'Usage: node build-concepts-ja.mjs <en-entries.jsonl> <core-ja.json> <ja-source2-senses.json> <oewn.xml.gz> <work-dir> [<packs-dir> <manifest-path>]',
  );
}

const packsDir = packsDirArg || workDir;
const manifestPath = manifestPathArg || join(packsDir, 'pack-manifest.json');
mkdirSync(workDir, { recursive: true });
mkdirSync(packsDir, { recursive: true });
mkdirSync(dirname(manifestPath), { recursive: true });

const FUNCTION_WORDS = new Set(
  `a an the this that these those i you he she it we they me him her us them my your his its our
their mine yours ours theirs be am is are was were been being do does did have has had will would shall should can could may
might must of in on at to for from by with about as into onto over under up down out off than then so and or but if because
while when where what which who whom whose why how not no yes all any some each every both either neither one there here
very too also just only even still yet again ever never more most less least much many few such own same other another
let get got make made go went come came say said thing things way`.split(/\s+/),
);

const STOP_STEMS = new Set([
  'to', 'a', 'an', 'the', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'or', 'and', 'as', 'from', 'something', 'someone', 'one', 'person', 'act', 'state', 'being',
]);

const KANA_ONLY_RE = /^[\u3040-\u30ffー\s]+$/;
const BAD_KANA_TAIL_RE = /(?:の|な|に|で|を|て|ない|られる|できる)$/;
const BAD_ROMAJI_TAIL_RE = /\b(?:nai|dekiru|sotte|han'i|rareru|rarenai)\b/i;
const BAD_ROMAJI_PARTICLE_END_RE = /\b(?:no|na|ni|de|o|te)$/;
const SIMPLE_EN_TRIGGER_RE = /^[a-z]+(?: [a-z]+)?$/;

function kataToHira(s) {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += s[i];
    }
  }
  return out;
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function readOewn(path) {
  const info = new Map(); // lower -> { totalSenses, byPos: { n, v, a, r } }
  let current = null;
  let curPos = '';
  const rl = createInterface({ input: createReadStream(path).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    let m;
    if ((m = /<Lemma writtenForm="([^"]*)" partOfSpeech="([^"]+)"/.exec(line))) {
      const key = m[1].toLowerCase();
      curPos = m[2] === 's' ? 'a' : m[2];
      current = info.get(key);
      if (!current) {
        current = { totalSenses: 0, byPos: { n: 0, v: 0, a: 0, r: 0 } };
        info.set(key, current);
      }
    } else if (current && /<Sense id=/.test(line)) {
      current.totalSenses += 1;
      if (curPos in current.byPos) current.byPos[curPos] += 1;
    }
  }
  return info;
}

const coreRawBuf = readFileSync(corePath);
const core = JSON.parse(coreRawBuf.toString('utf8'));
const source2 = JSON.parse(readFileSync(source2Path, 'utf8'));
const coreItems = core.items; // [lemma, reading, levelIdx, posStr, glossEn]
const idByLemma = new Map();
for (let id = 0; id < coreItems.length; id += 1) {
  idByLemma.set(coreItems[id][0], id);
}

const oewn = await readOewn(oewnPath);

// Aggregate en-entries.jsonl (merging main + /translations subpages)
const pagesByWord = new Map();
const rlEntries = createInterface({ input: createReadStream(entriesPath), crlfDelay: Infinity });
for await (const line of rlEntries) {
  if (!line) continue;
  const rec = JSON.parse(line);
  if (FUNCTION_WORDS.has(rec.word)) continue;
  let agg = pagesByWord.get(rec.word);
  if (!agg) {
    agg = {
      otherPos: false,
      cleanCounts: { n: 0, v: 0, a: 0, r: 0 },
      defGlosses: { n: [], v: [], a: [], r: [] },
      tables: [],
    };
    pagesByWord.set(rec.word, agg);
  }
  if (rec.otherPos) agg.otherPos = true;
  for (const p of ['n', 'v', 'a', 'r']) {
    agg.cleanCounts[p] += rec.cleanCounts?.[p] ?? 0;
    for (const g of rec.defGlosses?.[p] ?? []) {
      if (agg.defGlosses[p].length < 8) agg.defGlosses[p].push(g);
    }
  }
  for (const t of rec.tables ?? []) {
    agg.tables.push(t);
  }
}

function validateJaTableItem(item, tablePos) {
  if (item.bad === 1) return null;
  // Strict alt rule: if alt differs from w, only accept alt as a complete core lemma; never strip back to w.
  const surface = (item.alt || item.w || '').trim();
  if (!surface) return null;
  const targetId = idByLemma.get(surface);
  if (targetId === undefined) return null;

  const [lemma, reading, _levelIdx, posStr] = coreItems[targetId];
  // Require canonical POS compatibility
  if (!tablePos || !posStr.includes(tablePos)) return null;

  // Validate tr hints (both kana and romaji) to catch phrases & homographs
  if (item.tr) {
    const parts = item.tr
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const rawKana = parts.find((p) => KANA_ONLY_RE.test(p))?.replace(/\s+/g, '') ?? '';
    if (rawKana) {
      if (BAD_KANA_TAIL_RE.test(rawKana)) {
        const tail2 = rawKana.slice(-2);
        const tail3 = rawKana.slice(-3);
        const matchesLemmaTail =
          lemma.endsWith(rawKana.slice(-1)) ||
          (tail2 === 'ない' && lemma.endsWith('ない')) ||
          (tail3 === 'られる' && lemma.endsWith('られる')) ||
          (tail3 === 'できる' && lemma.endsWith('できる'));
        if (!matchesLemmaTail) return null;
      }
      if (rawKana.endsWith('する') && !lemma.endsWith('する')) {
        if (!(tablePos === 'v' && posStr.includes('v'))) return null;
      }
      if (reading) {
        let normHint = kataToHira(rawKana);
        if (tablePos === 'v' && posStr.includes('v') && normHint.endsWith('する') && !lemma.endsWith('する')) {
          normHint = normHint.slice(0, -2);
        }
        const normCore = kataToHira(reading);
        if (normHint !== normCore) return null;
      }
    }
    const romaji = parts.find((p) => /[a-zA-Z]/.test(p)) ?? '';
    if (romaji) {
      if (romaji.includes(' ') && (BAD_ROMAJI_TAIL_RE.test(romaji) || BAD_ROMAJI_PARTICLE_END_RE.test(romaji))) {
        if (!/(?:する|ない|だ)$/.test(lemma)) return null;
      }
      if (/\bsuru$/i.test(romaji) && !lemma.endsWith('する') && !(tablePos === 'v' && posStr.includes('v'))) {
        return null;
      }
    }
  }

  return targetId;
}

function glossStems(s) {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_STEMS.has(w)),
  );
}

function sharesGlossStem(a, b) {
  const sa = glossStems(a);
  const sb = glossStems(b);
  for (const w of sa) {
    if (sb.has(w)) return true;
  }
  return false;
}

// Per English word: matched concepts and off-target glosses
// Concept: { en, pos, gloss, targets: Map<targetId, 'table'|'entry'> }
const wordData = new Map();
function getWordEntry(en) {
  let e = wordData.get(en);
  if (!e) {
    e = {
      concepts: [],
      offTarget: [],
      matchedPos: new Set(),
      otherPos: false,
      totalCleanDefs: 0,
    };
    wordData.set(en, e);
  }
  return e;
}

const FORM_OF_GLOSS_RE =
  /\b(?:simple present|simple past|past participle|present participle|third-person singular|second-person|first-person|plural of|comparative of|superlative of|alternative spelling|alternative form|inflection of)\b/i;

function isJmdictCorroborated(en, targetId) {
  const s2 = source2[targetId];
  if (!s2) return false;
  const enLower = en.toLowerCase();
  const enStem = enLower.slice(0, Math.min(enLower.length, 5));
  for (const sense of s2.senses) {
    for (const g of sense.glosses) {
      const gl = g.toLowerCase();
      if (gl.includes(enLower)) return true;
      // Stem match for morphological pairs (e.g. financial <-> finance, memorize <-> memorise)
      for (const tok of gl.split(/[^a-z]+/)) {
        if (tok.length >= 4 && enStem.length >= 4 && tok.startsWith(enStem)) return true;
        if (enLower.length >= 4 && tok.length >= 4 && enLower.startsWith(tok.slice(0, 4)) && Math.abs(tok.length - enLower.length) <= 4) {
          return true;
        }
      }
    }
  }
  return false;
}

// Source 1: Wiktionary tables
for (const [en, agg] of pagesByWord) {
  const entry = getWordEntry(en);
  entry.otherPos = agg.otherPos;
  entry.totalCleanDefs = Object.values(agg.cleanCounts).reduce((a, b) => a + b, 0);

  const tablePosSeen = new Set();
  for (const t of agg.tables) {
    if (t.pos) tablePosSeen.add(t.pos);
    if (t.bad === 1 || FORM_OF_GLOSS_RE.test(t.gloss)) continue;
    const jaList = t.tr?.ja;
    const tPos = t.pos;
    if (!jaList || jaList.length === 0) {
      if (t.gloss && entry.offTarget.length < 4 && !entry.offTarget.includes(t.gloss)) {
        entry.offTarget.push(t.gloss);
      }
      continue;
    }

    const validIds = [];
    for (const item of jaList) {
      const tid = validateJaTableItem(item, tPos);
      if (tid !== null && !validIds.includes(tid)) {
        validIds.push(tid);
      }
    }

    if (validIds.length > 0) {
      // Check if an identical (pos, gloss) concept already exists (e.g. main + subpage)
      let concept = entry.concepts.find((c) => c.pos === tPos && c.gloss === t.gloss);
      if (!concept) {
        concept = { en, pos: tPos, gloss: t.gloss || en, targets: new Map() };
        entry.concepts.push(concept);
      }
      entry.matchedPos.add(tPos);
      for (const tid of validIds) {
        concept.targets.set(tid, 'table');
      }
    } else if (t.gloss && entry.offTarget.length < 4 && !entry.offTarget.includes(t.gloss)) {
      entry.offTarget.push(t.gloss);
    }
  }

  // Track common English POS definitions only when that POS has NO translation tables at all (e.g. ambient adj)
  for (const p of ['n', 'v', 'a', 'r']) {
    if (agg.cleanCounts[p] > 0 && !tablePosSeen.has(p)) {
      for (const dg of agg.defGlosses[p].slice(0, 2)) {
        const shortDg = dg.split(/[;]/)[0].trim().slice(0, 55);
        if (shortDg && entry.offTarget.length < 4 && !entry.offTarget.includes(shortDg)) {
          entry.offTarget.push(shortDg);
        }
      }
    }
  }
}

// Source 2: Clean JMdict fallback
function extractSource2Triggers(glossRaw) {
  if (/[()[\]/\\:;]|\d/.test(glossRaw)) return [];
  let s = glossRaw.trim();
  let forcedVerb = false;
  if (/^to /i.test(s)) {
    forcedVerb = true;
    s = s.slice(3).trim();
  } else {
    s = s.replace(/^(?:a|an|the)\s+/i, '').trim();
  }
  if (!SIMPLE_EN_TRIGGER_RE.test(s) || s.length < 2) return [];
  const lower = s.toLowerCase();
  if (FUNCTION_WORDS.has(lower)) return [];
  return [{ en: lower, forcedVerb, raw: glossRaw }];
}

const coveredByTable = new Set();
for (const data of wordData.values()) {
  for (const c of data.concepts) {
    for (const [tid, src] of c.targets) {
      if (src === 'table') coveredByTable.add(tid);
    }
  }
}

for (let targetId = 0; targetId < source2.length; targetId += 1) {
  const s2 = source2[targetId];
  const alreadyCovered = coveredByTable.has(targetId);
  const candidateSenses = alreadyCovered ? s2.senses.slice(0, 1) : s2.senses.slice(0, 2);

  const collected = [];
  for (const sense of candidateSenses) {
    if (sense.pos.length === 0) continue;
    const rawGlosses = alreadyCovered ? sense.glosses.slice(0, 1) : sense.glosses.slice(0, 3);
    const fullContextGloss = sense.glosses.slice(0, 2).join('; ');
    for (const rawGloss of rawGlosses) {
      for (const trig of extractSource2Triggers(rawGloss)) {
        const ow = oewn.get(trig.en);
        if (!ow) continue; // Only attach Source 2 triggers that are real OEWN English lemmas
        const allowedPos = trig.forcedVerb ? ['v'] : sense.pos;
        const matchedPos = allowedPos.filter((p) => (ow.byPos[p] ?? 0) > 0);
        if (matchedPos.length === 0) continue;
        const chosenPos = matchedPos[0];
        if (alreadyCovered && ow.byPos[chosenPos] !== 1) continue;
        collected.push({ trig, ow, chosenPos, fullContextGloss });
      }
    }
  }

  const singleWordHits = collected.filter((x) => !x.trig.en.includes(' '));
  const finalHits = singleWordHits.length > 0 ? singleWordHits : collected;

  for (const { trig, ow, chosenPos, fullContextGloss } of finalHits) {
    const entry = getWordEntry(trig.en);
    const samePosConcepts = entry.concepts.filter((c) => c.pos === chosenPos);

    let targetConcept = null;
    if (
      samePosConcepts.length === 1 &&
      (ow.byPos[chosenPos] === 1 || sharesGlossStem(samePosConcepts[0].gloss, fullContextGloss))
    ) {
      targetConcept = samePosConcepts[0];
    } else if (samePosConcepts.length > 1) {
      targetConcept = samePosConcepts.find((c) => sharesGlossStem(c.gloss, fullContextGloss)) ?? null;
    }

    if (targetConcept) {
      if (!targetConcept.targets.has(targetId)) {
        targetConcept.targets.set(targetId, 'entry');
      }
    } else if (ow.byPos[chosenPos] === 1 && samePosConcepts.length >= 1) {
      const first = samePosConcepts[0];
      if (!first.targets.has(targetId)) first.targets.set(targetId, 'entry');
    } else {
      entry.concepts.push({
        en: trig.en,
        pos: chosenPos,
        gloss: fullContextGloss,
        targets: new Map([[targetId, 'entry']]),
      });
    }
  }
}

// Sort targets inside each concept by JLPT levelIdx asc, then JMdict common desc, then targetId asc
function sortTargetPairs(targetsMap) {
  return [...targetsMap.entries()].sort(([idA], [idB]) => {
    const lvDiff = coreItems[idA][2] - coreItems[idB][2];
    if (lvDiff !== 0) return lvDiff;
    const comDiff = (source2[idB].common ? 1 : 0) - (source2[idA].common ? 1 : 0);
    if (comDiff !== 0) return comDiff;
    return idA - idB;
  });
}

const conceptsStream = createWriteStream(join(workDir, 'concepts-ja.jsonl'));
const enToJaEntries = Object.create(null);
const jaToEnMap = new Map(); // jaLemma -> Array<[pos, en, gloss]>

let conceptId = 0;
let safeWordCount = 0;
const reachableIds = new Set();

const cmpCodepoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

for (const [en, data] of [...wordData.entries()].sort(([a], [b]) => cmpCodepoint(a, b))) {
  if (data.concepts.length === 0) continue;

  // Deduplicate concepts that ended up with identical target sets on the same POS
  const keptConcepts = [];
  for (const c of data.concepts) {
    const sorted = sortTargetPairs(c.targets);
    const sig = `${c.pos}:${sorted.map(([id]) => id).join(',')}`;
    const existing = keptConcepts.find((k) => k.sig === sig);
    if (existing) {
      for (const [id, src] of sorted) {
        if (src === 'table') existing.targets.set(id, 'table');
      }
    } else {
      keptConcepts.push({ ...c, sig });
    }
  }

  const ow = oewn.get(en);
  const singleConcept = keptConcepts[0];
  const hasTableTarget = [...singleConcept.targets.values()].some((src) => src === 'table');
  const hasCorroboratedTarget = [...singleConcept.targets.entries()].some(
    ([tid, src]) => src === 'table' && isJmdictCorroborated(en, tid),
  );
  const isInflectedSurfacePage = /(?:ing|ed)$/.test(en) && !ow?.byPos[singleConcept.pos];
  const isLocalSafe =
    keptConcepts.length === 1 &&
    data.offTarget.length === 0 &&
    !data.otherPos &&
    !en.includes(' ') &&
    en.length >= 3 &&
    !isInflectedSurfacePage &&
    ow?.totalSenses === 1 &&
    (ow.byPos[singleConcept.pos] ?? 0) > 0 &&
    data.totalCleanDefs <= 2 &&
    hasTableTarget &&
    hasCorroboratedTarget;

  if (isLocalSafe) safeWordCount += 1;

  const compactSenses = [];
  for (const c of keptConcepts.slice(0, 8)) {
    const sorted = sortTargetPairs(c.targets);
    const targetIds = [];
    let verifiedMask = 0;
    for (let i = 0; i < sorted.length; i += 1) {
      const [tid, src] = sorted[i];
      targetIds.push(tid);
      reachableIds.add(tid);
      if (src === 'table' && i < 30) verifiedMask |= 1 << i;
      // Record in reverse index ja -> en (capped at MAX_SENSES_PER_SPAN = 8)
      const jaLemma = coreItems[tid][0];
      const revList = jaToEnMap.get(jaLemma) ?? jaToEnMap.set(jaLemma, []).get(jaLemma);
      if (revList.length < 8 && !revList.some((x) => x[1] === en && x[0] === c.pos)) {
        revList.push([c.pos, en, c.gloss.slice(0, 80)]);
      }
    }

    conceptsStream.write(
      `${JSON.stringify({
        id: conceptId++,
        en,
        pos: c.pos,
        gloss: c.gloss,
        ja: sorted.map(([id, src]) => ({ id, w: coreItems[id][0], lv: core.levels[coreItems[id][2]], src })),
      })}\n`,
    );

    compactSenses.push([c.pos, c.gloss.slice(0, 55), targetIds, verifiedMask]);
  }

  const hasAnyTableTarget = compactSenses.some((s) => s[3] > 0);
  const remainingSlots = Math.max(0, Math.min(2, 8 - compactSenses.length));
  const off =
    compactSenses.length <= 2 && !isLocalSafe && hasAnyTableTarget
      ? data.offTarget.slice(0, remainingSlots).map((g) => g.slice(0, 45))
      : [];
  enToJaEntries[en] = off.length > 0 ? [isLocalSafe ? 1 : 0, compactSenses, off] : [isLocalSafe ? 1 : 0, compactSenses];
}

conceptsStream.end();

const coreGz = gzipSync(coreRawBuf);
const coreSha = sha256Hex(coreRawBuf);
writeFileSync(join(packsDir, 'core-ja.json.gz'), coreGz);

const enToJaObj = { v: 2, src: 'en', tgt: 'ja', entries: enToJaEntries };
const enToJaRawBuf = Buffer.from(JSON.stringify(enToJaObj), 'utf8');
const enToJaGz = gzipSync(enToJaRawBuf);
const enToJaSha = sha256Hex(enToJaRawBuf);
writeFileSync(join(workDir, 'en-to-ja.json'), enToJaRawBuf);
writeFileSync(join(packsDir, 'en-to-ja.json.gz'), enToJaGz);

const jaToEnObj = {
  v: 2,
  src: 'ja',
  tgt: 'en',
  entries: Object.fromEntries([...jaToEnMap.entries()].sort(([a], [b]) => cmpCodepoint(a, b))),
};
const jaToEnRawBuf = Buffer.from(JSON.stringify(jaToEnObj), 'utf8');
const jaToEnGz = gzipSync(jaToEnRawBuf);
const jaToEnSha = sha256Hex(jaToEnRawBuf);
writeFileSync(join(workDir, 'ja-to-en.json'), jaToEnRawBuf);
writeFileSync(join(packsDir, 'ja-to-en.json.gz'), jaToEnGz);

const enEntryCount = Object.keys(enToJaEntries).length;
const jaEntryCount = Object.keys(jaToEnObj.entries).length;

const manifestObj = {
  v: 2,
  packs: {
    'core-ja': {
      version: coreSha.slice(0, 12),
      file: 'packs/core-ja.json.gz',
      sha256: coreSha,
      rawBytes: coreRawBuf.length,
      gzBytes: coreGz.length,
      itemCount: coreItems.length,
    },
    'en-to-ja': {
      version: enToJaSha.slice(0, 12),
      file: 'packs/en-to-ja.json.gz',
      sha256: enToJaSha,
      rawBytes: enToJaRawBuf.length,
      gzBytes: enToJaGz.length,
      itemCount: enEntryCount,
    },
    'ja-to-en': {
      version: jaToEnSha.slice(0, 12),
      file: 'packs/ja-to-en.json.gz',
      sha256: jaToEnSha,
      rawBytes: jaToEnRawBuf.length,
      gzBytes: jaToEnGz.length,
      itemCount: jaEntryCount,
    },
  },
};
writeFileSync(manifestPath, `${JSON.stringify(manifestObj, null, 2)}\n`, 'utf8');

console.log(
  `[concepts-ja] enEntries=${enEntryCount}, localSafeEn=${safeWordCount}, ` +
    `concepts=${conceptId}, reachableJa=${reachableIds.size}/${coreItems.length} (${((100 * reachableIds.size) / coreItems.length).toFixed(1)}%)`,
);
console.log(
  `[sizes] core-ja: raw=${(coreRawBuf.length / 1024).toFixed(1)} KB, gz=${(coreGz.length / 1024).toFixed(1)} KB | ` +
    `en-to-ja: raw=${(enToJaRawBuf.length / 1024).toFixed(1)} KB, gz=${(enToJaGz.length / 1024).toFixed(1)} KB | ` +
    `ja-to-en: raw=${(jaToEnRawBuf.length / 1024).toFixed(1)} KB, gz=${(jaToEnGz.length / 1024).toFixed(1)} KB`,
);
console.log(`[manifest] wrote ${manifestPath}`);
