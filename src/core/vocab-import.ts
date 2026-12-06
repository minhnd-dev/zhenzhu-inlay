import { z } from 'zod';
import { InlayError } from '../shared/errors.js';
import {
  SerializedFsrsCardSchema,
  type SerializedFsrsCard,
  type TargetLang,
  type VocabImportFormat,
  type VocabImportTarget,
} from '../shared/types.js';
import { createInitialFsrsCard } from './fsrs.js';

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ENTRIES = 50_000;

export interface ImportedDueCardCandidate {
  lemma: string;
  reading: string;
  gloss: string;
  sentence?: string;
  fsrsCard: SerializedFsrsCard;
}

export interface ParsedVocabImport {
  knownWords: string[];
  dueCards: ImportedDueCardCandidate[];
  skipped: number;
}

const CJK_RE = /[\u3040-\u30ff\u4e00-\u9fff]/;
const KANA_ONLY_RE = /^[\u3040-\u30ffー\s]+$/;
const PINYIN_TONE_RE = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/i;

const HEADER_COLUMN_NAMES = new Set([
  'term',
  'lemma',
  'word',
  'front',
  'zh',
  'ja',
  'hanzi',
  'kanji',
  'vocabulary',
  'vocab',
  'meaning',
  'gloss',
  'reading',
  'pinyin',
  'furigana',
  'back',
  'definition',
  'english',
  'vietnamese',
  'vi',
  'en',
  'notes',
]);

const ZhenzhuJsonItemSchema = z
  .object({
    term: z.string().trim().min(1).max(128).optional(),
    lemma: z.string().trim().min(1).max(128).optional(),
    zh: z.string().trim().min(1).max(128).optional(),
    word: z.string().trim().min(1).max(128).optional(),
    reading: z.string().max(256).optional(),
    pinyin: z.string().max(256).optional(),
    meaning: z.string().max(512).optional(),
    gloss: z.string().max(512).optional(),
    sentence: z.string().max(1000).optional(),
    targetLang: z.enum(['zh', 'ja']).optional(),
    fsrsCard: SerializedFsrsCardSchema.optional(),
  })
  .passthrough();

function parseCsvLine(line: string, lineNumber: number): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      if (current.length > 0) {
        throw new InlayError(
          'invalid_request',
          `Malformed CSV quote on line ${lineNumber}.`,
        );
      }
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  if (inQuotes) {
    throw new InlayError(
      'invalid_request',
      `Unclosed CSV quote on line ${lineNumber}.`,
    );
  }

  fields.push(current.trim());
  return fields;
}

function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]*>/g, '').trim();
}

function isLikelyReading(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return KANA_ONLY_RE.test(trimmed) || PINYIN_TONE_RE.test(trimmed);
}

function isHeaderRow(columns: readonly string[]): boolean {
  if (!columns.some((c) => c.length > 0)) {
    return false;
  }
  if (columns.some((c) => CJK_RE.test(c))) {
    return false;
  }
  return columns.every((c) => c === '' || HEADER_COLUMN_NAMES.has(c.toLowerCase()));
}

function extractDelimitedRow(columns: readonly string[]): {
  lemma: string;
  reading: string;
  gloss: string;
} {
  if (columns.length === 0) {
    return { lemma: '', reading: '', gloss: '' };
  }
  if (columns.length === 1) {
    return { lemma: columns[0] ?? '', reading: '', gloss: '' };
  }

  const cjkIndex = columns.findIndex((col) => CJK_RE.test(col));
  const lemmaIndex = cjkIndex !== -1 ? cjkIndex : 0;
  const lemma = columns[lemmaIndex] ?? '';

  if (columns.length === 2) {
    const other = columns[lemmaIndex === 0 ? 1 : 0] ?? '';
    if (lemmaIndex === 0 && isLikelyReading(other)) {
      return { lemma, reading: other.slice(0, 256), gloss: '' };
    }
    return { lemma, reading: '', gloss: other.slice(0, 512) };
  }

  let reading = '';
  let gloss = '';

  if (lemmaIndex === 0) {
    const col1 = columns[1] ?? '';
    const col2 = columns.slice(2).filter(Boolean).join(', ');
    if (col1 && col2 && !isLikelyReading(col1) && isLikelyReading(col2)) {
      gloss = col1;
      reading = col2;
    } else if (col1 && !col2) {
      if (isLikelyReading(col1)) {
        reading = col1;
      } else {
        gloss = col1;
      }
    } else {
      reading = col1;
      gloss = col2;
    }
  } else {
    const others = columns.filter((_, idx) => idx !== lemmaIndex).filter(Boolean);
    const firstOther = others[0] ?? '';
    const secondOther = others.slice(1).join(', ');
    if (firstOther && secondOther) {
      if (isLikelyReading(firstOther) && !isLikelyReading(secondOther)) {
        reading = firstOther;
        gloss = secondOther;
      } else {
        gloss = firstOther;
        reading = secondOther;
      }
    } else if (firstOther) {
      if (isLikelyReading(firstOther)) {
        reading = firstOther;
      } else {
        gloss = firstOther;
      }
    }
  }

  return {
    lemma,
    reading: reading.slice(0, 256),
    gloss: gloss.slice(0, 512),
  };
}

function parseDelimitedImport(
  content: string,
  format: 'csv' | 'tsv' | 'anki_txt',
  importTarget: VocabImportTarget,
  now: Date,
): ParsedVocabImport {
  const lines = content.split(/\r?\n/);
  const seenLemmas = new Set<string>();
  const knownWords: string[] = [];
  const dueCards: ImportedDueCardCandidate[] = [];
  let skipped = 0;
  let totalProcessed = 0;
  let checkedHeader = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNumber = idx + 1;
    const rawLine = lines[idx] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed) {
      continue;
    }
    if (format === 'anki_txt' && trimmed.startsWith('#')) {
      continue;
    }

    const rawColumns =
      format === 'csv'
        ? parseCsvLine(rawLine, lineNumber)
        : rawLine.split('\t').map((col) => col.trim());
    const columns =
      format === 'anki_txt' ? rawColumns.map((col) => stripHtmlTags(col)) : rawColumns;

    if (!checkedHeader) {
      checkedHeader = true;
      if (isHeaderRow(columns)) {
        continue;
      }
    }

    const { lemma, reading, gloss } = extractDelimitedRow(columns);
    if (!lemma || lemma.length > 128) {
      skipped += 1;
      continue;
    }

    totalProcessed += 1;
    if (totalProcessed > MAX_IMPORT_ENTRIES) {
      throw new InlayError(
        'invalid_request',
        `Import exceeds the maximum limit of ${MAX_IMPORT_ENTRIES.toLocaleString()} entries (line ${lineNumber}).`,
      );
    }

    if (seenLemmas.has(lemma)) {
      skipped += 1;
      continue;
    }
    seenLemmas.add(lemma);

    if (importTarget === 'study') {
      dueCards.push({
        lemma,
        reading,
        gloss,
        fsrsCard: createInitialFsrsCard(now),
      });
    } else {
      knownWords.push(lemma);
    }
  }

  return {
    knownWords,
    dueCards,
    skipped,
  };
}

function parseZhenzhuJsonImport(
  content: string,
  targetLang: TargetLang,
  importTarget: VocabImportTarget,
  now: Date,
): ParsedVocabImport {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new InlayError('invalid_request', 'Zhenzhu JSON import is not valid JSON.');
  }

  let rawItems: unknown[];
  if (Array.isArray(raw)) {
    rawItems = raw;
  } else if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (Array.isArray(record.cards)) {
      rawItems = record.cards;
    } else if (Array.isArray(record.items)) {
      rawItems = record.items;
    } else {
      throw new InlayError(
        'invalid_request',
        'Zhenzhu JSON must be an array or an object with a "cards" or "items" array.',
      );
    }
  } else {
    throw new InlayError(
      'invalid_request',
      'Zhenzhu JSON must be an array or an object with a "cards" or "items" array.',
    );
  }

  if (rawItems.length > MAX_IMPORT_ENTRIES) {
    throw new InlayError(
      'invalid_request',
      `Import exceeds the maximum limit of ${MAX_IMPORT_ENTRIES.toLocaleString()} entries (found ${rawItems.length}).`,
    );
  }

  const knownSet = new Set<string>();
  const dueMap = new Map<string, ImportedDueCardCandidate>();
  let skipped = 0;

  for (let i = 0; i < rawItems.length; i += 1) {
    const parsed = ZhenzhuJsonItemSchema.safeParse(rawItems[i]);
    if (!parsed.success) {
      throw new InlayError(
        'invalid_request',
        `Invalid Zhenzhu JSON item at index ${i}.`,
      );
    }

    const item = parsed.data;
    if (item.targetLang && item.targetLang !== targetLang) {
      skipped += 1;
      continue;
    }

    const lemma = (item.term ?? item.lemma ?? item.zh ?? item.word ?? '').trim();
    if (!lemma) {
      throw new InlayError(
        'invalid_request',
        `Missing term/lemma/zh/word field at item index ${i}.`,
      );
    }

    const reading = (item.reading ?? item.pinyin ?? '').trim();
    const gloss = (item.meaning ?? item.gloss ?? '').trim();

    if (item.fsrsCard || importTarget === 'study') {
      dueMap.set(lemma, {
        lemma,
        reading,
        gloss,
        ...(item.sentence ? { sentence: item.sentence.trim() } : {}),
        fsrsCard: item.fsrsCard ?? createInitialFsrsCard(now),
      });
    } else if (knownSet.has(lemma)) {
      skipped += 1;
    } else {
      knownSet.add(lemma);
    }
  }

  return {
    knownWords: [...knownSet],
    dueCards: [...dueMap.values()],
    skipped,
  };
}

/**
 * Parses and strictly validates vocabulary imports (`csv`, `tsv`, `anki_txt`, `zhenzhu_json`)
 * enforcing the 10 MB size cap and 50,000 entry cap before returning.
 */
export function parseVocabImport(
  format: VocabImportFormat,
  content: string,
  targetLang: TargetLang,
  importTarget: VocabImportTarget = 'known',
  now: Date = new Date(),
): ParsedVocabImport {
  const byteLength = new TextEncoder().encode(content).length;
  if (byteLength > MAX_IMPORT_BYTES) {
    throw new InlayError(
      'invalid_request',
      `Import exceeds the 10 MB size limit (${Math.ceil(byteLength / (1024 * 1024))} MB).`,
    );
  }

  if (!content.trim()) {
    throw new InlayError('invalid_request', 'Import content is empty.');
  }

  if (format === 'zhenzhu_json') {
    return parseZhenzhuJsonImport(content, targetLang, importTarget, now);
  }
  return parseDelimitedImport(content, format, importTarget, now);
}
