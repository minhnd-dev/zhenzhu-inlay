#!/usr/bin/env node
// @ts-check
/**
 * Builds `src/shared/data/en-phrases.json`: English noun phrases of two to four words that do not
 * mean what their words say, such as "hot dog" or "ice cream" (`phrases`, any case), and names such
 * as "White House" (`names`, counted only when the page capitalizes them the same way). Both include
 * their plurals.
 * `src/core/word-boundaries.ts` treats them as one word, so "dog" is not replaced inside "hot dog".
 * Every opaque phrase is kept, not only those with a core lexicon word, because personal decks can
 * replace any word.
 *
 * Source: Open English WordNet 2025 (CC BY 4.0), https://github.com/globalwordnet/english-wordnet
 *
 * Usage:
 *   node scripts/dicts/build-en-phrases.mjs [--input path/to/english-wordnet-2025.xml.gz]
 */
import { createReadStream, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = resolve(__dirname, '../..');
const OUT_PATH = resolve(EXT_ROOT, 'src/shared/data/en-phrases.json');

const WORDNET_URL =
  'https://github.com/globalwordnet/english-wordnet/releases/download/2025-edition/english-wordnet-2025.xml.gz';
// The file is 11.4 MB.
const FETCH_TIMEOUT_MS = 180_000;
// The extension bundles this file, so a large jump in size should be a decision, not an accident.
const MAX_OUTPUT_BYTES = 2_000_000;

const ENTRY_RE = /<LexicalEntry id="([^"]+)"/;
const LEMMA_RE = /<Lemma writtenForm="([^"]*)" partOfSpeech="([^"]+)"/;
const SENSE_RE = /<Sense id="[^"]*" synset="([^"]+)"/;
const SYNSET_RE = /<Synset id="([^"]+)"[^>]*members="([^"]*)"/;
const HYPERNYM_RE = /<SynsetRelation relType="(?:hypernym|instance_hypernym)" target="([^"]+)"/;
const PHRASE_RE = /^[a-z]+(?: [a-z]+){1,3}$/;
// Noun entries that start with a function word read literally in running text: "the city" is
// London's financial district in WordNet, and "at home" a reception, but in a sentence they are
// usually any city and someone's home.
const LEADING_FUNCTION_WORD_RE = /^(?:the|a|an|at|on|in|of|for|by|to|no|all) /;
// Phrases WordNet lists only with an idiomatic sense ("cold water": disparagement) although in
// running text they are nearly always literal.
const LITERAL_PHRASES = new Set(['cold water', 'hot water', 'free time', 'good time']);
// How far up the hypernym tree to look for the head word: "high school" -> "secondary school"
// -> "school" is two steps.
const MAX_HYPERNYM_DEPTH = 3;
const XML_ENTITIES = /** @type {Record<string, string>} */ ({
  '&amp;': '&',
  '&apos;': "'",
  '&quot;': '"',
  '&lt;': '<',
  '&gt;': '>',
});

function parseArgs(argv) {
  const inputIndex = argv.indexOf('--input');
  return { input: inputIndex >= 0 ? argv[inputIndex + 1] : undefined };
}

/** @returns {Promise<NodeJS.ReadableStream>} the gzipped WordNet XML, from disk or GitHub. */
async function openWordNet(input) {
  if (input) return createReadStream(input);
  const res = await fetch(WORDNET_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} fetching ${WORDNET_URL}`);
  }
  return Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream} */ (res.body));
}

/** Returns the normalized phrase, or undefined when the lemma is not a 2–4 word phrase. */
function normalizeLemma(rawLemma) {
  const lemma = rawLemma.replace(/&(?:amp|apos|quot|lt|gt);/g, (entity) => XML_ENTITIES[entity] ?? entity);
  const phrase = lemma.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
  return PHRASE_RE.test(phrase) ? phrase : undefined;
}

/**
 * Reads the entries and synsets of a WordNet LMF XML file, one element per line as OEWN writes it.
 * @returns {Promise<{
 *   entries: Map<string, { form: string, pos: string, synsets: string[] }>,
 *   synsets: Map<string, { members: string[], hypernyms: string[] }>,
 * }>}
 */
async function readWordNet(stream) {
  const entries = new Map();
  const synsets = new Map();
  let entry;
  let synset;
  const lines = createInterface({ input: stream.pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    let m;
    if ((m = ENTRY_RE.exec(line))) {
      entry = { form: '', pos: '', synsets: [] };
      entries.set(m[1], entry);
    } else if (entry && (m = LEMMA_RE.exec(line))) {
      entry.form = m[1] ?? '';
      entry.pos = m[2] ?? '';
    } else if (entry && (m = SENSE_RE.exec(line))) {
      entry.synsets.push(m[1]);
    } else if ((m = SYNSET_RE.exec(line))) {
      synset = { members: (m[2] ?? '').split(' ').filter(Boolean), hypernyms: [] };
      synsets.set(m[1], synset);
    } else if (synset && (m = HYPERNYM_RE.exec(line))) {
      synset.hypernyms.push(m[1]);
    }
  }
  return { entries, synsets };
}

/** Whether a synset has `head` itself as a member, written in lowercase as the head is. */
function hasMember(synset, head, entries) {
  return synset.members.some((id) => entries.get(id)?.form === head);
}

/** Whether the synset or one of its hypernyms (up to `MAX_HYPERNYM_DEPTH` up) has `head`. */
function reachesHead(synsetId, head, entries, synsets, { includeSelf }) {
  const self = synsets.get(synsetId);
  if (includeSelf && self && hasMember(self, head, entries)) return true;
  let frontier = [synsetId];
  const seen = new Set(frontier);
  for (let depth = 0; depth < MAX_HYPERNYM_DEPTH && frontier.length > 0; depth += 1) {
    const next = [];
    for (const id of frontier) {
      for (const hypernymId of synsets.get(id)?.hypernyms ?? []) {
        if (seen.has(hypernymId)) continue;
        seen.add(hypernymId);
        const hypernym = synsets.get(hypernymId);
        if (!hypernym) continue;
        if (hasMember(hypernym, head, entries)) return true;
        next.push(hypernymId);
      }
    }
    frontier = next;
  }
  return false;
}

/**
 * Whether the noun phrase means what its words say, judged by its last word:
 * - one sense is a kind of it: "red wine" is a wine, "drinking water" is a water;
 * - or every sense is it or a kind of it: "phone call" is a call.
 * "hot dog" is a sandwich, and "dog" names only one of its senses (the sausage), so it stays one
 * word, as does "ice cream" (a frozen dessert).
 */
function isKindOfHead(phraseEntry, head, entries, synsets) {
  const senses = phraseEntry.synsets;
  if (senses.some((id) => reachesHead(id, head, entries, synsets, { includeSelf: false }))) {
    return true;
  }
  return senses.length > 0 && senses.every((id) => reachesHead(id, head, entries, synsets, { includeSelf: true }));
}

/**
 * The regular plural of a noun phrase ("hot dog" -> "hot dogs", "White House" -> "White Houses");
 * irregular ones are missed.
 */
function pluralOf(phrase) {
  if (/(?:s|x|z|ch|sh)$/.test(phrase)) return `${phrase}es`;
  if (/[^aeiou]y$/.test(phrase)) return `${phrase.slice(0, -1)}ies`;
  return `${phrase}s`;
}

/**
 * Noun phrases that are not a kind of their last word, split by case. A phrase WordNet writes with
 * a capital last word ("White House") is a name: the page has to capitalize it the same way for it
 * to count, so "a white house" still reads as two words. Other phrases, including names whose last
 * word is lowercase ("Easter egg", "French toast"), count in any case, since pages often write
 * those in lowercase and the lowercase words rarely mean anything else. Verb phrases are left out
 * because the page has them inflected ("looked after"), and adjective and adverb phrases because
 * most read literally ("at home").
 */
function selectOpaqueNounPhrases(entries, synsets) {
  const phrases = new Set();
  const names = new Map();
  for (const entry of entries.values()) {
    if (entry.pos !== 'n') continue;
    const phrase = normalizeLemma(entry.form);
    if (!phrase || LEADING_FUNCTION_WORD_RE.test(phrase) || LITERAL_PHRASES.has(phrase)) continue;
    if (isKindOfHead(entry, phrase.split(' ').at(-1), entries, synsets)) continue;
    const form = entry.form.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (/^\p{Lu}/u.test(form.split(' ').at(-1) ?? '')) {
      names.set(phrase, form);
      names.set(pluralOf(phrase), pluralOf(form));
    } else {
      phrases.add(phrase);
      phrases.add(pluralOf(phrase));
    }
  }
  // A phrase that is also an ordinary noun ("china shop" vs a name) counts in any case.
  for (const phrase of phrases) names.delete(phrase);
  return { phrases: [...phrases].sort(), names: [...names.values()].sort() };
}

async function main() {
  const { input } = parseArgs(process.argv.slice(2));
  const { entries, synsets } = await readWordNet(await openWordNet(input));
  if (entries.size === 0 || synsets.size === 0) {
    throw new Error('No entries or synsets found; is the input a WordNet LMF XML file?');
  }

  const { phrases, names } = selectOpaqueNounPhrases(entries, synsets);
  const json = `${JSON.stringify({ phrases, names })}\n`;
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_OUTPUT_BYTES) {
    throw new Error(`en-phrases.json would be ${bytes} bytes, over the ${MAX_OUTPUT_BYTES} limit`);
  }
  writeFileSync(OUT_PATH, json);
  console.log(`[en-phrases] ${entries.size} entries -> ${phrases.length} phrases, ${names.length} names, ${bytes} bytes`);
}

main().catch((err) => {
  console.error(`[en-phrases] failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
