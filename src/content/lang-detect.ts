import type { SourceLang } from '../shared/types.js';

const PROTECTED_DESCENDANT_SELECTOR =
  'code, pre, script, style, noscript, svg, input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), .inlay-token, .inlay-sentence-wrap, rt, rp';

const MAX_SAMPLE_CHARS = 2_000;

const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\uff66-\uff9f]/;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const HANZI_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const VI_DIACRITIC_RE =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
const VI_EXCLUSIVE_RE =
  /[ăđơưằắẳẵặầấẩẫậềếểễệỉĩịỏõọồốổỗộờớởỡợủũụừứửữựỳỷỹỵ]/i;
const LATIN_RE = /[A-Za-z]/;

function isProtectedElement(el: Element): boolean {
  return el.matches(PROTECTED_DESCENDANT_SELECTOR);
}

/**
 * Extracts visible text from `el` while ignoring protected code/form/editable descendants.
 */
export function extractViewportBlockText(el: Element): string {
  if (isProtectedElement(el)) {
    return '';
  }

  const parts: string[] = [];
  const doc = el.ownerDocument;
  const nodeFilter: NodeFilter = {
    acceptNode(node: Node): number {
      if (node.nodeType === 1) {
        const element = node as Element;
        if (isProtectedElement(element)) {
          return 2; // NodeFilter.FILTER_REJECT (skips subtree)
        }
        return 3; // NodeFilter.FILTER_SKIP
      }
      if (node.nodeType === 3) {
        return 1; // NodeFilter.FILTER_ACCEPT
      }
      return 3;
    },
  };

  // NodeFilter.SHOW_ELEMENT (1) | NodeFilter.SHOW_TEXT (4) = 5
  const walker = doc.createTreeWalker(el, 5, nodeFilter);
  let current = walker.nextNode();
  while (current) {
    if (current.nodeType === 3 && current.textContent) {
      parts.push(current.textContent);
    }
    current = walker.nextNode();
  }

  return parts.join('').replace(/\s+/g, ' ').trim();
}

function parseHtmlLangPrefix(doc: Document): SourceLang | 'vi' | null {
  const raw = doc.documentElement?.getAttribute('lang')?.trim().toLowerCase() ?? '';
  if (!raw) {
    return null;
  }
  const primary = raw.split(/[-_]/)[0] ?? '';
  if (primary === 'zh' || primary === 'ja' || primary === 'vi' || primary === 'en' || primary === 'ko') {
    return primary;
  }
  return null;
}

function sampleVisibleText(doc: Document, maxChars: number = MAX_SAMPLE_CHARS): string {
  const root = doc.body ?? doc.documentElement;
  if (!root) {
    return '';
  }

  let collected = '';
  const nodeFilter: NodeFilter = {
    acceptNode(node: Node): number {
      if (node.nodeType === 1) {
        const element = node as Element;
        if (isProtectedElement(element)) {
          return 2; // FILTER_REJECT
        }
        return 3; // FILTER_SKIP
      }
      if (node.nodeType === 3) {
        return 1; // FILTER_ACCEPT
      }
      return 3;
    },
  };

  const walker = doc.createTreeWalker(root, 5, nodeFilter);
  let current = walker.nextNode();
  while (current && collected.length < maxChars) {
    const chunk = current.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    if (chunk) {
      collected = collected ? `${collected} ${chunk}` : chunk;
    }
    current = walker.nextNode();
  }

  return collected.slice(0, maxChars);
}

/**
 * Detects the dominant supported source language of `doc` (`en`, `zh`, `ja`, `ko`) from `<html lang>`
 * and up to 2,000 visible text characters, returning `null` for unsupported languages (including
 * Vietnamese) so they are never misclassified as English.
 */
export function detectPageLanguage(doc: Document): SourceLang | null {
  const attrLang = parseHtmlLangPrefix(doc);
  const sample = sampleVisibleText(doc, MAX_SAMPLE_CHARS);

  let kanaCount = 0;
  let hangulCount = 0;
  let hanziCount = 0;
  let viDiacriticsCount = 0;
  let viExclusiveCount = 0;
  let latinCount = 0;

  for (const ch of sample) {
    if (KANA_RE.test(ch)) {
      kanaCount += 1;
    } else if (HANGUL_RE.test(ch)) {
      hangulCount += 1;
    } else if (HANZI_RE.test(ch)) {
      hanziCount += 1;
    } else if (VI_DIACRITIC_RE.test(ch)) {
      viDiacriticsCount += 1;
      if (VI_EXCLUSIVE_RE.test(ch)) {
        viExclusiveCount += 1;
      }
      latinCount += 1;
    } else if (LATIN_RE.test(ch)) {
      latinCount += 1;
    }
  }

  const cjkCount = kanaCount + hangulCount + hanziCount;
  const totalLetters = cjkCount + latinCount;
  // Korean text mixes in few Han characters, so Hangul outnumbers Kana and Han together. A Chinese or
  // Japanese page with a "한국어" language link does not.
  const hangulLeadsCjk = hangulCount >= 3 && hangulCount >= kanaCount + hanziCount;

  // Strong CJK/Hangul body signal overrides missing or misconfigured <html lang>.
  if (totalLetters >= 10 && cjkCount >= Math.max(6, Math.floor(totalLetters * 0.3))) {
    if (hangulLeadsCjk) {
      return 'ko';
    }
    if (kanaCount >= 2) {
      return 'ja';
    }
    if (hanziCount >= 6) {
      return 'zh';
    }
  }

  // Korean page with Hangul even when sample is short.
  if (hangulCount >= 3 && hangulCount > latinCount) {
    return 'ko';
  }

  // Japanese page with Kana even when Kanji dominates or sample is short.
  if (kanaCount >= 3 && kanaCount + hanziCount > latinCount) {
    return 'ja';
  }

  // Vietnamese body signal prevents misclassifying Vietnamese pages as English while keeping
  // English articles that contain occasional loanword accents ("résumé", "Pokémon", "café").
  const diacriticRatio = latinCount > 0 ? viDiacriticsCount / latinCount : 0;
  const looksVietnamese =
    latinCount >= 12 &&
    attrLang !== 'zh' &&
    attrLang !== 'ja' &&
    attrLang !== 'ko' &&
    (attrLang === 'en'
      ? viExclusiveCount >= 3 && diacriticRatio >= 0.1
      : (viExclusiveCount >= 2 && diacriticRatio >= 0.05) ||
        (viDiacriticsCount >= 6 && diacriticRatio >= 0.12));
  if (looksVietnamese) {
    return null;
  }

  if (attrLang !== null) {
    if (attrLang === 'vi') {
      return null;
    }
    if (attrLang === 'zh' && kanaCount >= 3 && cjkCount > latinCount) {
      return 'ja';
    }
    if ((attrLang === 'zh' || attrLang === 'ja') && hangulLeadsCjk && cjkCount > latinCount) {
      return 'ko';
    }
    return attrLang;
  }

  // Last resort for very short pages, so any Hangul counts (not 3+ as in hangulLeadsCjk), but only
  // when it leads: a few Hangul letters in a mostly Latin or Han page (a language menu, a name) are
  // not a Korean page.
  if (hangulCount > 0 && hangulCount >= latinCount && hangulCount >= kanaCount + hanziCount) {
    return 'ko';
  }
  if (kanaCount > 0) {
    return 'ja';
  }
  if (hanziCount >= 4) {
    return 'zh';
  }
  if (viDiacriticsCount >= 2 && latinCount >= 6) {
    return null;
  }
  if (latinCount >= 8) {
    return 'en';
  }

  return null;
}
