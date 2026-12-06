#!/usr/bin/env node
/**
 * Downloads and builds compact cumulative proficiency level wordlists
 * (`ja-levels.json`, `ko-levels.json`, `es-levels.json`, `en-levels.json`)
 * from open-source lexical datasets (~5,000–8,000 lemmas per language).
 *
 * Sources:
 *  - JA (JLPT N5..N1): jamsinclair/open-anki-jlpt-decks (MIT / CC-BY-SA)
 *  - KO (TOPIK 1..6): julienshim/combined_korean_vocabulary_list (MIT / NIKL CC-BY-SA 2.0 KR)
 *  - EN (CEFR A1..C1): openlanguageprofiles/olp-en-cefrj (CC-BY-SA 4.0)
 *  - ES (≈ A1..C1, frequency bands, not CEFR lists): hermitdave/FrequencyWords es_50k (CC-BY-SA 4.0)
 *
 * Usage:
 *   node scripts/dicts/build-levels.mjs [--only ja,ko,es,en]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = resolve(__dirname, '../..');
const DATA_DIR = resolve(EXT_ROOT, 'src/shared/data');
const FETCH_TIMEOUT_MS = 30_000;

const URLS = {
  ja: {
    jlpt_n5: 'https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n5.csv',
    jlpt_n4: 'https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n4.csv',
    jlpt_n3: 'https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n3.csv',
    jlpt_n2: 'https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n2.csv',
    jlpt_n1: 'https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n1.csv',
  },
  ko: 'https://raw.githubusercontent.com/julienshim/combined_korean_vocabulary_list/master/results.tsv',
  enCefrj: 'https://raw.githubusercontent.com/openlanguageprofiles/olp-en-cefrj/master/cefrj-vocabulary-profile-1.5.csv',
  enOctanove: 'https://raw.githubusercontent.com/openlanguageprofiles/olp-en-cefrj/master/octanove-vocabulary-profile-c1c2-1.0.csv',
  esFreq: 'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/es/es_50k.txt',
};

function parseArgs(argv) {
  let showHelp = false;
  let only = new Set(['ja', 'ko', 'es', 'en']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') showHelp = true;
    if (arg === '--only' && argv[i + 1]) {
      only = new Set(
        argv[++i]
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      );
    }
  }
  return { showHelp, only };
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text();
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const JA_CORE_SEEDS = [
  '私', '食べる', '飲む', '見る', '聞く', '行く', '来る', '帰る', '本', '学校',
  '友達', '先生', '学生', '家', '駅', '電車', '時間', '今日', '明日', '昨日',
  '天気', '電話', '会社', '仕事', 'コーヒー', '図書館', '銀行', '病院',
];

async function buildJaLevels() {
  const seen = new Set();
  const bands = {
    jlpt_n5: [],
    jlpt_n4: [],
    jlpt_n3: [],
    jlpt_n2: [],
    jlpt_n1: [],
  };

  for (const seed of JA_CORE_SEEDS) {
    seen.add(seed);
    bands.jlpt_n5.push(seed);
  }

  for (const [level, url] of Object.entries(URLS.ja)) {
    const raw = await fetchText(url);
    const rows = parseCsvRows(raw);
    for (let i = 1; i < rows.length; i++) {
      const expr = (rows[i]?.[0] ?? '').trim();
      const reading = (rows[i]?.[1] ?? '').trim();
      const lemma = expr || reading;
      if (!lemma || seen.has(lemma)) continue;
      seen.add(lemma);
      bands[level].push(lemma);
    }
  }
  return bands;
}

const HANGUL_ONLY_RE = /^[\uac00-\ud7af]{1,12}$/;
const KO_A1_SEEDS = [
  '사람', '시간', '오늘', '내일', '커피', '물', '책', '학교', '집', '친구',
  '선생님', '학생', '음식', '먹다', '마시다', '가다', '오다', '보다', '읽다', '쓰다',
  '크다', '작다', '좋다', '많다', '은행', '병원', '회사', '일', '날씨', '사랑',
];

async function buildKoLevels() {
  const raw = await fetchText(URLS.ko);
  const lines = raw.split(/\r?\n/);
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split('\t');
    const rankNum = Number.parseInt((cols[0] ?? '').trim(), 10);
    const rawWord = (cols[1] ?? '').trim();
    const niklLevel = (cols[5] ?? '').trim();
    const topikLevel = (cols[6] ?? '').trim();

    if (!rawWord || rawWord.includes('-') || rawWord.includes(' ')) continue;
    const cleaned = rawWord.replace(/\d+$/, '');
    if (!HANGUL_ONLY_RE.test(cleaned)) continue;

    rows.push({
      lemma: cleaned,
      rank: Number.isFinite(rankNum) ? rankNum : 999_999,
      niklLevel,
      topikLevel,
    });
  }

  rows.sort((a, b) => a.rank - b.rank);

  const bands = {
    topik1: [],
    topik2: [],
    topik3: [],
    topik4: [],
    topik5: [],
    topik6: [],
  };
  const seen = new Set();

  for (const seed of KO_A1_SEEDS) {
    seen.add(seed);
    bands.topik1.push(seed);
  }

  const pushUnique = (band, lemma) => {
    if (seen.has(lemma)) return false;
    seen.add(lemma);
    bands[band].push(lemma);
    return true;
  };

  const beginnerPool = [];
  const interPool = [];
  const advPool = [];

  for (const item of rows) {
    if (item.niklLevel === 'A' || item.topikLevel === '초급') {
      beginnerPool.push(item.lemma);
    } else if (item.niklLevel === 'B' || item.topikLevel === '중급') {
      interPool.push(item.lemma);
    } else {
      advPool.push(item.lemma);
    }
  }

  for (const lemma of beginnerPool) {
    if (bands.topik1.length < 450) {
      pushUnique('topik1', lemma);
    } else {
      pushUnique('topik2', lemma);
    }
  }

  const interOverflow = [];
  for (const lemma of interPool) {
    if (bands.topik3.length < 1_200) {
      pushUnique('topik3', lemma);
    } else if (bands.topik4.length < 1_500) {
      pushUnique('topik4', lemma);
    } else {
      interOverflow.push(lemma);
    }
  }

  for (const lemma of [...advPool.slice(0, 450), ...interOverflow, ...advPool.slice(450)]) {
    if (bands.topik5.length < 1_000) {
      pushUnique('topik5', lemma);
    } else {
      pushUnique('topik6', lemma);
    }
  }

  return bands;
}

const EN_WORD_RE = /^[a-z]{2,20}$/;
const EN_A1_SEEDS = [
  'water', 'coffee', 'book', 'house', 'school', 'friend', 'time', 'today', 'tomorrow', 'food',
  'day', 'night', 'city', 'bank', 'work', 'family', 'name', 'big', 'small', 'good',
  'new', 'eat', 'drink', 'speak', 'read', 'write', 'live', 'go', 'come', 'morning',
];

async function buildEnLevels() {
  const [cefrjRaw, c1Raw] = await Promise.all([
    fetchText(URLS.enCefrj),
    fetchText(URLS.enOctanove),
  ]);

  const bands = {
    cefr_a1: [],
    cefr_a2: [],
    cefr_b1: [],
    cefr_b2: [],
    cefr_c1: [],
  };
  const seen = new Set();

  for (const seed of EN_A1_SEEDS) {
    seen.add(seed);
    bands.cefr_a1.push(seed);
  }

  const ingestRows = (csvText) => {
    const rows = parseCsvRows(csvText);
    for (let i = 1; i < rows.length; i++) {
      const headword = (rows[i]?.[0] ?? '').trim();
      const cefr = (rows[i]?.[2] ?? '').trim().toUpperCase();
      const bandKey =
        cefr === 'A1'
          ? 'cefr_a1'
          : cefr === 'A2'
            ? 'cefr_a2'
            : cefr === 'B1'
              ? 'cefr_b1'
              : cefr === 'B2'
                ? 'cefr_b2'
                : cefr === 'C1'
                  ? 'cefr_c1'
                  : null;
      if (!bandKey || !headword) continue;

      for (const part of headword.split('/')) {
        const cleaned = part.trim().toLowerCase();
        if (!EN_WORD_RE.test(cleaned) || seen.has(cleaned)) continue;
        seen.add(cleaned);
        bands[bandKey].push(cleaned);
      }
    }
  };

  ingestRows(cefrjRaw);
  ingestRows(c1Raw);
  return bands;
}

const ES_WORD_RE = /^[a-záéíóúüñ]{2,20}$/;
const ES_SEEDS = {
  cefr_a1: [
    'agua', 'café', 'libro', 'casa', 'escuela', 'amigo', 'tiempo', 'hoy', 'mañana', 'comida',
    'pan', 'día', 'noche', 'ciudad', 'banco', 'trabajo', 'familia', 'nombre', 'grande', 'pequeño',
    'bueno', 'nuevo', 'comer', 'beber', 'hablar', 'leer', 'escribir', 'vivir', 'ir', 'venir',
  ],
  cefr_a2: [
    'viaje', 'aeropuerto', 'biblioteca', 'hospital', 'mercado', 'pregunta', 'respuesta', 'problema',
    'noticia', 'música', 'película', 'salud', 'dinero', 'buscar', 'encontrar', 'aprender',
    'enseñar', 'necesitar', 'pensar', 'recordar',
  ],
};

// Band sizes; their running totals are SPANISH_LEVEL_TOP_WORDS in src/shared/languages.ts.
const ES_BAND_TARGETS = [
  ['cefr_a1', 500],
  ['cefr_a2', 700],
  ['cefr_b1', 1_300],
  ['cefr_b2', 1_500],
  ['cefr_c1', 1_500],
];

async function buildEsLevels() {
  const raw = await fetchText(URLS.esFreq);
  const lines = raw.split(/\r?\n/);

  const bands = {
    cefr_a1: [],
    cefr_a2: [],
    cefr_b1: [],
    cefr_b2: [],
    cefr_c1: [],
  };
  const seen = new Set();

  for (const [bandKey, list] of Object.entries(ES_SEEDS)) {
    for (const seed of list) {
      if (!seen.has(seed)) {
        seen.add(seed);
        bands[bandKey].push(seed);
      }
    }
  }

  let bandIdx = 0;
  for (const line of lines) {
    while (
      bandIdx < ES_BAND_TARGETS.length &&
      bands[ES_BAND_TARGETS[bandIdx][0]].length >= ES_BAND_TARGETS[bandIdx][1]
    ) {
      bandIdx += 1;
    }
    if (bandIdx >= ES_BAND_TARGETS.length) break;

    const spaceIdx = line.indexOf(' ');
    const token = (spaceIdx === -1 ? line : line.slice(0, spaceIdx)).trim().toLowerCase();
    if (!ES_WORD_RE.test(token) || seen.has(token)) continue;
    // Skip regular plural inflection when singular already exists.
    if (token.endsWith('s') && seen.has(token.slice(0, -1))) continue;
    if (token.endsWith('es') && seen.has(token.slice(0, -2))) continue;

    seen.add(token);
    bands[ES_BAND_TARGETS[bandIdx][0]].push(token);
  }

  return bands;
}

function writeLevelJson(fileName, data) {
  const outPath = resolve(DATA_DIR, fileName);
  const json = JSON.stringify(data);
  writeFileSync(outPath, json);
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const total = Object.values(data).reduce((sum, arr) => sum + arr.length, 0);
  console.log(`${fileName}: ${total} lemmas (${Math.round(Buffer.byteLength(json) / 1024)} KB)`, counts);
}

async function main() {
  const { showHelp, only } = parseArgs(process.argv.slice(2));
  if (showHelp) {
    console.log('Usage: node scripts/dicts/build-levels.mjs [--only ja,ko,es,en]');
    console.log('Fetches open-source proficiency wordlists into src/shared/data/*-levels.json.');
    process.exit(0);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  if (only.has('ja')) writeLevelJson('ja-levels.json', await buildJaLevels());
  if (only.has('ko')) writeLevelJson('ko-levels.json', await buildKoLevels());
  if (only.has('en')) writeLevelJson('en-levels.json', await buildEnLevels());
  if (only.has('es')) writeLevelJson('es-levels.json', await buildEsLevels());
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
