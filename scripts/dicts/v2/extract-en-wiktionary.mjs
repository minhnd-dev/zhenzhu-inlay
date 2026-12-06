// Spike v2: balanced-brace/bracket Wiktionary extractor for English entries,
// translation tables (ja, cmn, ko, es, vi), clean # definitions, qualifiers, and zh-see.
// Usage: bzcat enwiktionary.xml.bz2 | node extract-en-wiktionary.mjs <en-entries.jsonl> <zh-see.jsonl>
import { createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';

const [outPath, zhSeePath] = process.argv.slice(2);
if (!outPath || !zhSeePath) {
  throw new Error('Usage: node extract-en-wiktionary.mjs <en-entries.jsonl> <zh-see.jsonl>');
}

const out = createWriteStream(outPath);
const zhSee = createWriteStream(zhSeePath);

const TARGET_LANGS = new Set(['ja', 'cmn', 'ko', 'es', 'vi']);
const POS_TO_CANON = new Map([
  ['Noun', 'n'],
  ['Verb', 'v'],
  ['Adjective', 'a'],
  ['Adverb', 'r'],
]);
const OTHER_POS = new Set([
  'Proper noun',
  'Preposition',
  'Conjunction',
  'Interjection',
  'Pronoun',
  'Determiner',
  'Article',
  'Numeral',
  'Phrase',
  'Idiom',
  'Proverb',
  'Contraction',
  'Particle',
  'Prefix',
  'Suffix',
  'Affix',
  'Symbol',
  'Postposition',
  'Circumposition',
]);

const BAD_TAGS = new Set([
  'archaic',
  'obsolete',
  'dated',
  'vulgar',
  'slang',
  'rare',
  'dialectal',
  'dialect',
  'humorous',
  'jocular',
  'euphemistic',
  'derogatory',
  'offensive',
  'pejorative',
  'historical',
  'poetic',
  'literary',
  'nonstandard',
  'proscribed',
  'colloquial',
  'informal',
  'figurative',
  'figuratively',
  'idiomatic',
  'uncommon',
  'rarely',
  'chiefly',
  'regional',
  'eye dialect',
  'misspelling',
  'error',
  'childish',
  'slur',
  'coarse',
  'taboo',
  'internet slang',
  'text messaging',
]);

const FORM_OF_RE =
  /\{\{(?:plural of|inflection of|infl of|past of|past participle of|present participle of|simple past|en-past|en-third-person|en-simple|en-comparative|en-superlative|alternative form of|alt form|altform|alt spelling|alternative spelling of|misspelling of|obsolete spelling of|archaic spelling of|obsolete form of|archaic form of|short for|abbreviation of|initialism of|acronym of|ellipsis of)\b/i;

const EN_WORD_RE = /^[a-z][a-z' -]*$/;

const ENTITIES = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#039;': "'",
  '&apos;': "'",
};
const decode = (s) => s.replace(/&(?:lt|gt|amp|quot|#039|apos);/g, (e) => ENTITIES[e]);

/** Finds all top-level {{...}} templates in `str`, respecting nested {{}} and [[]]. */
function extractTemplates(str) {
  const results = [];
  let i = 0;
  while (i < str.length - 1) {
    if (str[i] === '{' && str[i + 1] === '{') {
      const start = i;
      let braceDepth = 1;
      let bracketDepth = 0;
      i += 2;
      while (i < str.length && braceDepth > 0) {
        const ch = str[i];
        const next = str[i + 1];
        if (ch === '[' && next === '[') {
          bracketDepth += 1;
          i += 2;
        } else if (ch === ']' && next === ']') {
          bracketDepth = Math.max(0, bracketDepth - 1);
          i += 2;
        } else if (ch === '{' && next === '{') {
          braceDepth += 1;
          i += 2;
        } else if (ch === '}' && next === '}') {
          braceDepth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      if (braceDepth === 0) {
        results.push({ start, end: i, inner: str.slice(start + 2, i - 2) });
      }
    } else {
      i += 1;
    }
  }
  return results;
}

/** Splits template inner text on `|` ONLY at braceDepth === 0 and bracketDepth === 0. */
function splitTemplateArgs(inner) {
  const args = [];
  let braceDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    const next = inner[i + 1];
    if (ch === '{' && next === '{') {
      braceDepth += 1;
      i += 1;
    } else if (ch === '}' && next === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
    } else if (ch === '[' && next === '[') {
      bracketDepth += 1;
      i += 1;
    } else if (ch === ']' && next === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
    } else if (ch === '|' && braceDepth === 0 && bracketDepth === 0) {
      args.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  args.push(inner.slice(start));
  return args;
}

/** Resolves [[target|display]] -> display and [[target]] -> target without breaking surrounding text. */
function resolveWikiLinks(s) {
  if (!s) return '';
  return s.replace(/\[\[([^\]]+)\]\]/g, (_, body) => {
    const pipe = body.indexOf('|');
    return pipe === -1 ? body : body.slice(pipe + 1);
  });
}

function parseTemplate(inner) {
  const parts = splitTemplateArgs(inner);
  const name = (parts[0] ?? '').trim();
  const positional = [];
  const named = Object.create(null);
  for (let i = 1; i < parts.length; i += 1) {
    const raw = parts[i];
    const eq = raw.indexOf('=');
    // Named parameter only when key is simple identifier (no braces/brackets before =)
    if (eq > 0 && /^[a-zA-Z0-9_-]+$/.test(raw.slice(0, eq).trim())) {
      named[raw.slice(0, eq).trim()] = raw.slice(eq + 1).trim();
    } else {
      positional.push(raw.trim());
    }
  }
  return { name, positional, named };
}

function textHasBadTag(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  for (const tag of BAD_TAGS) {
    const re = new RegExp(`(?:^|[^a-z])${tag.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:$|[^a-z])`);
    if (re.test(lower)) return true;
  }
  return false;
}

function cleanDefinitionLine(raw) {
  let bad = false;
  // Inspect templates before stripping
  for (const tpl of extractTemplates(raw)) {
    const { name, positional } = parseTemplate(tpl.inner);
    if (name === 'lb' || name === 'label' || name === 'q' || name === 'qualifier' || name === 'i') {
      for (const arg of positional) {
        if (textHasBadTag(arg)) bad = true;
      }
    }
  }
  // Replace inline link templates {{l|en|word}}, {{m|en|word}}, {{w|word}} with display
  let s = raw.replace(/\{\{(?:l|m|w)\|([^}]+)\}\}/g, (_, inner) => {
    const { positional } = parseTemplate(`x|${inner}`);
    return positional[1] || positional[0] || '';
  });
  // Strip remaining templates iteratively
  for (let pass = 0; pass < 3; pass += 1) {
    const tpls = extractTemplates(s);
    if (tpls.length === 0) break;
    let next = '';
    let cursor = 0;
    for (const tpl of tpls) {
      next += s.slice(cursor, tpl.start);
      cursor = tpl.end;
    }
    next += s.slice(cursor);
    s = next;
  }
  s = resolveWikiLinks(s)
    .replace(/'''?/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[:;,.\s]+|[:;,.\s]+$/g, '');
  return { bad, text: s };
}

function parseTransTop(inner) {
  const { name, positional, named } = parseTemplate(inner);
  let glossRaw = positional[0] ?? named.gloss ?? '';
  glossRaw = resolveWikiLinks(glossRaw).replace(/'''?/g, '').trim();
  const bad = textHasBadTag(glossRaw) && /\([^)]*\)/.test(glossRaw);
  return { name, gloss: glossRaw, bad };
}

function parseTranslationLine(line) {
  const tpls = extractTemplates(line);
  if (tpls.length === 0) return [];
  const items = [];
  for (let idx = 0; idx < tpls.length; idx += 1) {
    const tpl = tpls[idx];
    const parsed = parseTemplate(tpl.inner);
    const { name, positional, named } = parsed;
    if (name !== 't' && name !== 't+' && name !== 'tt' && name !== 'tt+' && name !== 't-simple') {
      continue;
    }
    const lang = (positional[0] ?? '').trim();
    if (!TARGET_LANGS.has(lang)) continue;
    const rawW = positional[1] ?? '';
    const w = resolveWikiLinks(rawW).trim();
    if (!w) continue;
    const alt = named.alt ? resolveWikiLinks(named.alt).trim() : '';
    const tr = named.tr ? named.tr.trim() : '';

    let bad = false;
    if (textHasBadTag(named.q) || textHasBadTag(named.qq)) bad = true;

    // Check immediately adjacent {{q|...}}/{{qualifier|...}}/{{i|...}} in the same segment
    const prevSep = Math.max(line.lastIndexOf(',', tpl.start), line.lastIndexOf(';', tpl.start), 0);
    const nextComma = line.indexOf(',', tpl.end);
    const nextSemi = line.indexOf(';', tpl.end);
    const segEnd =
      nextComma === -1 && nextSemi === -1
        ? line.length
        : Math.min(nextComma === -1 ? line.length : nextComma, nextSemi === -1 ? line.length : nextSemi);
    const seg = line.slice(prevSep, segEnd);
    for (const adj of extractTemplates(seg)) {
      const adjP = parseTemplate(adj.inner);
      if (adjP.name === 'q' || adjP.name === 'qualifier' || adjP.name === 'i' || adjP.name === 'g') {
        if (adjP.positional.some(textHasBadTag)) bad = true;
      }
    }
    // Check positional gender/tag params of {{t}} like |archaic| or parenthetical text in segment
    if (positional.slice(2).some(textHasBadTag)) bad = true;

    items.push({
      lang,
      w,
      ...(alt && alt !== w ? { alt } : {}),
      ...(tr ? { tr } : {}),
      ...(bad ? { bad: 1 } : {}),
    });
  }
  return items;
}

let title = '';
let ns = '';
let inText = false;
let textLines = [];
let pages = 0;
let emitted = 0;
let tablesCount = 0;

for await (const raw of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (!inText) {
    let m;
    if ((m = /<title>(.*)<\/title>/.exec(raw))) title = decode(m[1]);
    else if ((m = /<ns>(\d+)<\/ns>/.exec(raw))) ns = m[1];
    else if ((m = /<text[^>]*>(.*)$/.exec(raw))) {
      if (m[1].endsWith('</text>')) {
        handlePage(title, ns, [m[1].slice(0, -7)]);
      } else {
        inText = true;
        textLines = [m[1]];
      }
    }
    continue;
  }
  if (raw.endsWith('</text>')) {
    textLines.push(raw.slice(0, -7));
    inText = false;
    handlePage(title, ns, textLines);
    textLines = [];
  } else {
    textLines.push(raw);
  }
}

out.end();
zhSee.end();
console.error(`[extract-v2] pages=${pages} emitted=${emitted} tables=${tablesCount}`);

function handlePage(pageTitle, pageNs, rawLines) {
  if (pageNs !== '0') return;
  pages += 1;

  for (const encoded of rawLines) {
    const m = /^\{\{zh-see\|([^|}]+)(?:\|([^|}]*))?/.exec(encoded);
    const kind = (m?.[2] ?? '').trim();
    if (m && (kind === '' || kind === 's') && /^\p{Script=Han}+$/u.test(pageTitle)) {
      zhSee.write(`${JSON.stringify({ simp: pageTitle, trad: decode(m[1]).trim() })}\n`);
    }
  }

  const isSubpage = pageTitle.endsWith('/translations');
  const word = isSubpage ? pageTitle.slice(0, -13) : pageTitle;
  if (!EN_WORD_RE.test(word)) return;

  let inEnglish = false;
  let pos = '';
  let otherPos = false;
  let inDefs = false;
  let table = null;

  const cleanCounts = { n: 0, v: 0, a: 0, r: 0 };
  const defGlosses = { n: [], v: [], a: [], r: [] };
  const tables = [];

  for (const encoded of rawLines) {
    const line = decode(encoded);
    let m;
    if ((m = /^==([^=].*?)==\s*$/.exec(line))) {
      inEnglish = m[1].trim() === 'English';
      pos = '';
      inDefs = false;
      table = null;
      continue;
    }
    if (!inEnglish) continue;

    if ((m = /^={3,5}([^=].*?)={3,5}\s*$/.exec(line))) {
      const heading = m[1].trim();
      if (POS_TO_CANON.has(heading)) {
        pos = POS_TO_CANON.get(heading);
        inDefs = true;
      } else if (OTHER_POS.has(heading)) {
        otherPos = true;
        pos = '';
        inDefs = false;
      } else if (heading === 'Etymology' || heading.startsWith('Etymology ')) {
        pos = '';
        inDefs = false;
      } else {
        // Synonyms, Translations, Usage notes, References, etc.: stop # defs, keep POS for Translations
        inDefs = false;
      }
      continue;
    }

    // Parse English # definitions (only directly under n/v/a/r)
    if (inDefs && pos && /^#[^:*#]/.test(line)) {
      if (FORM_OF_RE.test(line)) continue;
      const { bad, text } = cleanDefinitionLine(line.slice(1).trim());
      if (!bad && text) {
        cleanCounts[pos] += 1;
        if (defGlosses[pos].length < 8) {
          defGlosses[pos].push(text.slice(0, 140));
        }
      }
      continue;
    }

    // Translation table headers
    if (/^\{\{(?:trans-top|trans-top-also|trans-top-see)\|/.test(line)) {
      const tpls = extractTemplates(line);
      if (tpls.length > 0) {
        const info = parseTransTop(tpls[0].inner);
        table = { pos, gloss: info.gloss, ...(info.bad ? { bad: 1 } : {}), tr: {} };
      }
      continue;
    }
    if (/^\{\{checktrans-top/.test(line)) {
      table = null;
      continue;
    }
    if (/^\{\{trans-bottom(?:\||\}\})/.test(line)) {
      if (table && Object.keys(table.tr).length > 0) {
        tables.push(table);
        tablesCount += 1;
      }
      table = null;
      continue;
    }
    if (table) {
      for (const item of parseTranslationLine(line)) {
        const list = (table.tr[item.lang] ??= []);
        const { lang: _lang, ...rest } = item;
        list.push(rest);
      }
    }
  }

  const hasDefs = Object.values(cleanCounts).some((c) => c > 0);
  if (hasDefs || tables.length > 0 || otherPos) {
    out.write(
      `${JSON.stringify({
        word,
        isSubpage,
        otherPos,
        cleanCounts,
        defGlosses,
        tables,
      })}\n`,
    );
    emitted += 1;
  }
}
