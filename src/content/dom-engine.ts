import { shouldShowReading } from '../core/fsrs.js';
import { lookupCommonWordGloss } from '../core/particle-dict.js';
import type {
  NativeLang,
  PinyinMode,
  SentenceTransform,
  SpanReplacement,
  TargetLang,
  TranslatedToken,
} from '../shared/types.js';

export const INLAY_STYLE_ID = 'inlay-styles';

export const PROTECTED_SELECTOR =
  'script, style, noscript, iframe, svg, canvas, code, pre, kbd, samp, input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), .inlay-token, .inlay-sentence-wrap, #inlay-overlay-host, #inlay-toast-host';

export type OverlayTargetPayload =
  | {
      kind: 'word_phrase';
      element: HTMLElement;
      replacement: SpanReplacement;
      isReverted?: boolean;
    }
  | {
      kind: 'sentence_i1';
      element: HTMLElement;
      transform: SentenceTransform;
      focusedToken?: TranslatedToken;
      isReverted?: boolean;
    };

export interface WordNodeMeta {
  word: TranslatedToken;
  sentenceWrapEl: HTMLSpanElement;
  transform: SentenceTransform;
}

export interface ToggleOriginalResult {
  isReverted: boolean;
  targetEl: HTMLElement;
  payload: OverlayTargetPayload;
}

export interface ApplyDomOptions {
  targetLang?: TargetLang;
  nativeLang?: NativeLang;
  onHoverTarget?: (payload: OverlayTargetPayload, anchorEl: HTMLElement) => void;
  onLeaveTarget?: (anchorEl: HTMLElement) => void;
}

const INLAY_CSS = `
.inlay-token {
  display: inline;
  cursor: pointer;
  background-color: rgba(35, 98, 209, 0.07);
  border-bottom: 1.5px dotted rgba(35, 98, 209, 0.55);
  border-radius: 3px;
  padding: 0 2px;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.inlay-token:hover,
.inlay-token:focus-visible {
  background-color: rgba(35, 98, 209, 0.14);
  outline: none;
}
.inlay-sentence-wrap {
  display: inline;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  color: inherit;
  background-color: rgba(35, 98, 209, 0.055);
  border-radius: 4px;
  padding: 0 2px;
  transition: background-color 140ms ease;
}
.inlay-sentence-wrap:hover {
  background-color: rgba(35, 98, 209, 0.09);
}
.inlay-phrase-wrap {
  background-color: rgba(35, 98, 209, 0.055);
  border-bottom: none;
  border-radius: 4px;
  padding: 0 2px;
}
.inlay-phrase-wrap:hover,
.inlay-phrase-wrap:focus-visible {
  background-color: rgba(35, 98, 209, 0.09);
  outline: none;
}
.inlay-word {
  display: inline;
  cursor: pointer;
  border-radius: 3px;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.inlay-word:hover,
.inlay-word:focus-visible {
  background-color: rgba(35, 98, 209, 0.13);
  outline: none;
}
.inlay-word-target {
  border-bottom: 1.5px dotted rgba(35, 98, 209, 0.58);
  padding: 0 1px;
}
.inlay-token-due,
.inlay-word-due {
  border-bottom: 2px dotted #b56910 !important;
  background-color: rgba(181, 105, 16, 0.09);
  border-radius: 3px;
  padding: 0 2px;
}
.inlay-token-due:hover,
.inlay-token-due:focus-visible,
.inlay-word-due:hover,
.inlay-word-due:focus-visible {
  background-color: rgba(181, 105, 16, 0.17);
  outline: none;
}
.inlay-token-known {
  border-bottom: none !important;
  background-color: transparent !important;
}
.inlay-token-known .inlay-rt {
  display: none;
}
.inlay-reverted {
  display: inline;
  cursor: pointer;
  background-color: transparent !important;
  border-bottom: 1.5px dotted rgba(99, 107, 122, 0.58) !important;
  border-radius: 3px;
  padding: 0 2px;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.inlay-reverted:hover,
.inlay-reverted:focus-visible {
  background-color: rgba(99, 107, 122, 0.1) !important;
  outline: none;
}
.inlay-alt-peek {
  display: inline;
  background-color: rgba(99, 107, 122, 0.08) !important;
  border-bottom: 1.5px dotted rgba(99, 107, 122, 0.48) !important;
  border-radius: 3px;
  padding: 0 2px;
}
.inlay-rt {
  font-size: 0.62em;
  font-weight: 500;
  color: #2362d1;
  user-select: none;
}
@media (prefers-color-scheme: dark) {
  .inlay-token {
    background-color: rgba(96, 165, 250, 0.12);
    border-bottom-color: rgba(96, 165, 250, 0.65);
  }
  .inlay-token:hover,
  .inlay-token:focus-visible {
    background-color: rgba(96, 165, 250, 0.2);
  }
  .inlay-sentence-wrap {
    background-color: rgba(96, 165, 250, 0.10);
  }
  .inlay-sentence-wrap:hover {
    background-color: rgba(96, 165, 250, 0.15);
  }
  .inlay-phrase-wrap {
    background-color: rgba(96, 165, 250, 0.10);
  }
  .inlay-phrase-wrap:hover,
  .inlay-phrase-wrap:focus-visible {
    background-color: rgba(96, 165, 250, 0.15);
  }
  .inlay-word:hover,
  .inlay-word:focus-visible {
    background-color: rgba(96, 165, 250, 0.22);
  }
  .inlay-word-target {
    border-bottom-color: rgba(96, 165, 250, 0.65);
  }
  .inlay-token-due,
  .inlay-word-due {
    border-bottom-color: #ffc466 !important;
    background-color: rgba(255, 196, 102, 0.14);
  }
  .inlay-token-due:hover,
  .inlay-token-due:focus-visible,
  .inlay-word-due:hover,
  .inlay-word-due:focus-visible {
    background-color: rgba(255, 196, 102, 0.22);
  }
  .inlay-reverted {
    border-bottom-color: rgba(154, 163, 178, 0.6) !important;
  }
  .inlay-reverted:hover,
  .inlay-reverted:focus-visible {
    background-color: rgba(154, 163, 178, 0.14) !important;
  }
  .inlay-alt-peek {
    background-color: rgba(154, 163, 178, 0.14) !important;
    border-bottom-color: rgba(154, 163, 178, 0.55) !important;
  }
  .inlay-rt {
    color: #60a5fa;
  }
}
@media (prefers-reduced-motion: reduce) {
  .inlay-token,
  .inlay-sentence-wrap,
  .inlay-phrase-wrap,
  .inlay-word,
  .inlay-reverted {
    transition: none;
  }
}
`;

interface TextNodeEntry {
  node: Text;
  rawText: string;
}

interface NormalizedSegment {
  node: Text;
  startNorm: number;
  endNorm: number;
  /** Maps each character index in the normalized slice back to an index in `node.data`. */
  domIndices: number[];
}

type TargetOriginalState =
  | {
      kind: 'word_phrase';
      element: HTMLSpanElement;
      replacement: SpanReplacement;
      isReverted: boolean;
      savedNodes: Node[] | null;
      originalNodes: Node[] | null;
    }
  | {
      kind: 'sentence_i1';
      element: HTMLSpanElement;
      transform: SentenceTransform;
      isReverted: boolean;
      savedNodes: Node[] | null;
      originalNodes: Node[] | null;
      hadTabIndex: boolean;
      lastFocusedToken?: TranslatedToken;
    };

const originalSnapshots = new WeakMap<Element, Node[]>();
const activeBlocks = new Set<Element>();
const wordMetaMap = new WeakMap<HTMLElement, WordNodeMeta>();
const targetStateMap = new WeakMap<HTMLElement, TargetOriginalState>();
const altPeekSavedNodes = new WeakMap<HTMLElement, Node[]>();

/**
 * Injects the single shared `<style id="inlay-styles">` stylesheet into `doc` if absent.
 */
function ensureInlayStyles(doc: Document): HTMLStyleElement {
  const existing = doc.getElementById(INLAY_STYLE_ID);
  if (existing && existing.tagName === 'STYLE') {
    return existing as HTMLStyleElement;
  }
  const style = doc.createElement('style');
  style.id = INLAY_STYLE_ID;
  style.textContent = INLAY_CSS;
  const host = doc.head ?? doc.documentElement;
  host.appendChild(style);
  return style;
}

function isProtectedNodeOrAncestor(node: Node, boundary: Element): boolean {
  let curr: Node | null = node;
  while (curr && curr !== boundary) {
    if (curr.nodeType === 1 && (curr as Element).matches(PROTECTED_SELECTOR)) {
      return true;
    }
    curr = curr.parentNode;
  }
  return boundary.matches(PROTECTED_SELECTOR);
}

/**
 * Returns true when `[start, end]` starts/ends in a protected element or spans across any
 * protected descendant (`<code>`, `<pre>`, `[contenteditable]`, etc.), preventing `deleteContents()`
 * from corrupting protected subtrees.
 */
function rangeIntersectsProtectedElement(
  block: Element,
  start: DomPosition,
  end: DomPosition,
): boolean {
  if (isProtectedNodeOrAncestor(start.node, block) || isProtectedNodeOrAncestor(end.node, block)) {
    return true;
  }
  if (start.node === end.node) {
    return false;
  }

  const doc = block.ownerDocument;
  const range = doc.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);

  const ancestor = range.commonAncestorContainer;
  if (
    ancestor.nodeType === 1 &&
    ancestor !== block &&
    isProtectedNodeOrAncestor(ancestor, block)
  ) {
    return true;
  }

  // NodeFilter.SHOW_ELEMENT (1) | NodeFilter.SHOW_TEXT (4) = 5
  const walker = doc.createTreeWalker(ancestor, 5);
  walker.currentNode = start.node;
  let current = walker.nextNode();
  while (current && current !== end.node) {
    if (current.nodeType === 1 && (current as Element).matches(PROTECTED_SELECTOR)) {
      return true;
    }
    current = walker.nextNode();
  }
  return false;
}

function closestAnchorInBlock(node: Node, boundary: Element): HTMLAnchorElement | null {
  let curr: Node | null = node;
  while (curr) {
    if (curr.nodeType === 1 && (curr as Element).tagName === 'A' && (curr as Element).hasAttribute('href')) {
      return curr as HTMLAnchorElement;
    }
    if (curr === boundary) break;
    curr = curr.parentNode;
  }
  return null;
}

function rangeCrossesAnchorBoundary(
  block: Element,
  start: DomPosition,
  end: DomPosition,
): boolean {
  const startAnchor = closestAnchorInBlock(start.node, block);
  const endAnchor = closestAnchorInBlock(end.node, block);
  if (startAnchor !== endAnchor) {
    return true;
  }
  if (start.node === end.node || startAnchor !== null) {
    return false;
  }

  const doc = block.ownerDocument;
  const range = doc.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);

  const walker = doc.createTreeWalker(range.commonAncestorContainer, 5);
  walker.currentNode = start.node;
  let current = walker.nextNode();
  while (current && current !== end.node) {
    if (current.nodeType === 1 && (current as Element).tagName === 'A' && (current as Element).hasAttribute('href')) {
      return true;
    }
    current = walker.nextNode();
  }
  return false;
}

function linksIn(nodes: readonly Node[]): HTMLAnchorElement[] {
  const links: HTMLAnchorElement[] = [];
  for (const node of nodes) {
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (el.tagName === 'A' && el.hasAttribute('href')) {
      links.push(el as HTMLAnchorElement);
    } else {
      links.push(...el.querySelectorAll<HTMLAnchorElement>('a[href]'));
    }
  }
  return links;
}

/** A link whose text is at least this share of the sentence is treated as the sentence's link. */
const SENTENCE_LINK_MIN_SHARE = 0.7;

/** True when the only text of `link` outside `range` is whitespace. */
function rangeCoversLinkText(range: Range, link: HTMLAnchorElement): boolean {
  const linkPartInRange = link.ownerDocument.createRange();
  linkPartInRange.selectNodeContents(link);
  if (link.contains(range.startContainer)) {
    linkPartInRange.setStart(range.startContainer, range.startOffset);
  }
  if (link.contains(range.endContainer)) {
    linkPartInRange.setEnd(range.endContainer, range.endOffset);
  }
  return linkPartInRange.toString().trim() === (link.textContent ?? '').trim();
}

/**
 * How a sentence is replaced without breaking the page's links:
 * - `skip`: the sentence cuts through a link's text. Replacing it would split the link, so the
 *   sentence stays untranslated.
 * - `replace`: replace `range`. Links wholly inside it are hidden while translated and come back
 *   with Show original and Alt-peek (they are kept in `originalNodes`). With `wrapIn`, the sentence
 *   is mostly that one link, so the translation is wrapped in a copy of it and stays clickable.
 */
type SentenceReplacement =
  | { kind: 'skip' }
  | { kind: 'replace'; range: Range; wrapIn?: HTMLAnchorElement }; // wrapIn: a detached copy

/** Plans the replacement of `sentence` (see SentenceReplacement). `sentence` itself is not changed. */
function planSentenceReplacement(block: Element, sentence: Range): SentenceReplacement {
  const startLink = closestAnchorInBlock(sentence.startContainer, block);
  const endLink = closestAnchorInBlock(sentence.endContainer, block);
  if (startLink !== null && startLink === endLink) {
    // The whole sentence is inside one link; the translation is inserted inside it too.
    return { kind: 'replace', range: sentence.cloneRange() };
  }
  if ([startLink, endLink].some((link) => link !== null && !rangeCoversLinkText(sentence, link))) {
    return { kind: 'skip' };
  }
  const range = widenToWholeLinks(sentence, startLink, endLink);
  const wrapIn = dominantLink(range);
  return wrapIn ? { kind: 'replace', range, wrapIn } : { kind: 'replace', range };
}

/**
 * A copy of `sentence` that starts before `startLink` and ends after `endLink` (when given), so
 * extracting it moves those links out whole instead of leaving an empty `<a>` on the page.
 */
function widenToWholeLinks(
  sentence: Range,
  startLink: HTMLAnchorElement | null,
  endLink: HTMLAnchorElement | null,
): Range {
  const range = sentence.cloneRange();
  if (startLink) range.setStartBefore(startLink);
  if (endLink) range.setEndAfter(endLink);
  return range;
}

/**
 * A detached copy of the range's only link, when that link holds at least SENTENCE_LINK_MIN_SHARE
 * of the range's text. Only its attributes are used (to wrap the translation in a link like it).
 */
function dominantLink(range: Range): HTMLAnchorElement | undefined {
  const nodes = Array.from(range.cloneContents().childNodes);
  const links = linksIn(nodes);
  const link = links[0];
  if (links.length !== 1 || !link) {
    return undefined;
  }
  const sentenceChars = nodes.map((n) => n.textContent ?? '').join('').trim().length;
  const linkChars = (link.textContent ?? '').trim().length;
  return sentenceChars > 0 && linkChars / sentenceChars >= SENTENCE_LINK_MIN_SHARE ? link : undefined;
}

function collectEligibleTextNodes(block: Element): TextNodeEntry[] {
  const doc = block.ownerDocument;
  const entries: TextNodeEntry[] = [];
  const filter: NodeFilter = {
    acceptNode(node: Node): number {
      if (node.nodeType === 1) {
        if ((node as Element).matches(PROTECTED_SELECTOR)) {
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

  const walker = doc.createTreeWalker(block, 5, filter);
  let current = walker.nextNode();
  while (current) {
    if (current.nodeType === 3) {
      const textNode = current as Text;
      entries.push({ node: textNode, rawText: textNode.data });
    }
    current = walker.nextNode();
  }
  return entries;
}

/**
 * Builds a whitespace-normalized text representation matching `extractViewportBlockText`
 * alongside exact DOM character offsets per `Text` node.
 */
function buildNormalizedIndex(block: Element): {
  normalized: string;
  segments: NormalizedSegment[];
} {
  const entries = collectEligibleTextNodes(block);
  const rawChars: { node: Text; domOffset: number; ch: string }[] = [];

  for (const entry of entries) {
    for (let i = 0; i < entry.rawText.length; i += 1) {
      rawChars.push({
        node: entry.node,
        domOffset: i,
        ch: entry.rawText.charAt(i),
      });
    }
  }

  // Collapse whitespace and trim edges identically to `.replace(/\s+/g, ' ').trim()`.
  let firstNonWs = 0;
  while (firstNonWs < rawChars.length && /\s/.test(rawChars[firstNonWs]!.ch)) {
    firstNonWs += 1;
  }
  let lastNonWs = rawChars.length - 1;
  while (lastNonWs >= firstNonWs && /\s/.test(rawChars[lastNonWs]!.ch)) {
    lastNonWs -= 1;
  }

  const normChars: { node: Text; domOffset: number; ch: string }[] = [];
  let inSpace = false;
  for (let i = firstNonWs; i <= lastNonWs; i += 1) {
    const item = rawChars[i];
    if (!item) continue;
    if (/\s/.test(item.ch)) {
      if (!inSpace) {
        normChars.push({ node: item.node, domOffset: item.domOffset, ch: ' ' });
        inSpace = true;
      }
    } else {
      normChars.push(item);
      inSpace = false;
    }
  }

  const normalized = normChars.map((c) => c.ch).join('');
  const segments: NormalizedSegment[] = [];

  for (let i = 0; i < normChars.length; i += 1) {
    const item = normChars[i]!;
    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg.node === item.node) {
      lastSeg.endNorm = i + 1;
      lastSeg.domIndices.push(item.domOffset);
    } else {
      segments.push({
        node: item.node,
        startNorm: i,
        endNorm: i + 1,
        domIndices: [item.domOffset],
      });
    }
  }

  return { normalized, segments };
}

interface DomPosition {
  node: Text;
  offset: number;
}

function resolveNormRange(
  segments: readonly NormalizedSegment[],
  startNorm: number,
  endNorm: number,
): { start: DomPosition; end: DomPosition } | null {
  if (endNorm <= startNorm) {
    return null;
  }

  let startPos: DomPosition | null = null;
  let endPos: DomPosition | null = null;

  for (const seg of segments) {
    if (startPos === null && startNorm >= seg.startNorm && startNorm < seg.endNorm) {
      const localIdx = startNorm - seg.startNorm;
      const domOffset = seg.domIndices[localIdx];
      if (domOffset !== undefined) {
        startPos = { node: seg.node, offset: domOffset };
      }
    }
    if (endNorm > seg.startNorm && endNorm <= seg.endNorm) {
      const lastCharLocalIdx = endNorm - 1 - seg.startNorm;
      const lastDomOffset = seg.domIndices[lastCharLocalIdx];
      if (lastDomOffset !== undefined) {
        endPos = { node: seg.node, offset: lastDomOffset + 1 };
      }
    }
  }

  if (!startPos || !endPos) {
    return null;
  }
  return { start: startPos, end: endPos };
}

function snapshotBlockIfNeeded(block: Element): void {
  if (!originalSnapshots.has(block)) {
    const clones = Array.from(block.childNodes, (child) => child.cloneNode(true));
    originalSnapshots.set(block, clones);
  }
  activeBlocks.add(block);
}

function restoreFromSnapshotWithoutClearing(block: Element): void {
  const snapshot = originalSnapshots.get(block);
  if (!snapshot) {
    return;
  }
  block.replaceChildren(...snapshot.map((node) => node.cloneNode(true)));
}

function createReadingNode(
  doc: Document,
  text: string,
  reading: string,
  showReading: boolean,
): Node {
  if (!showReading || !reading) {
    return doc.createTextNode(text);
  }
  const ruby = doc.createElement('ruby');
  ruby.appendChild(doc.createTextNode(text));
  const rt = doc.createElement('rt');
  rt.className = 'inlay-rt';
  rt.textContent = reading;
  ruby.appendChild(rt);
  return ruby;
}

function bindHoverHandlers(
  el: HTMLElement,
  payload: OverlayTargetPayload,
  options: ApplyDomOptions,
): void {
  if (options.onHoverTarget) {
    const hoverCb = options.onHoverTarget;
    el.addEventListener('mouseenter', () => hoverCb(payload, el));
    el.addEventListener('focus', () => hoverCb(payload, el));
  }
  if (options.onLeaveTarget) {
    const leaveCb = options.onLeaveTarget;
    el.addEventListener('mouseleave', () => leaveCb(el));
    el.addEventListener('blur', () => leaveCb(el));
  }
}

const KANA_CHAR_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
const PUNCT_OR_SPACE_RE = /^[\s\p{P}\p{S}]+$/u;
const FALLBACK_WORD_REGEX =
  /[\p{Script=Hiragana}]+|[\p{Script=Katakana}]+|\p{Script=Han}|[A-Za-z0-9_'-]+|[^\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}A-Za-z0-9_'-]+/gu;

const wordSegmenterCache: Partial<Record<TargetLang, Intl.Segmenter>> = {};

interface WordSegmentPiece {
  segment: string;
  isWordLike: boolean;
}

function segmentGapText(text: string, targetLang: TargetLang): WordSegmentPiece[] {
  if (!text) {
    return [];
  }
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    let segmenter = wordSegmenterCache[targetLang];
    if (!segmenter) {
      segmenter = new Intl.Segmenter(targetLang, {
        granularity: 'word',
      });
      wordSegmenterCache[targetLang] = segmenter;
    }
    const pieces: WordSegmentPiece[] = [];
    for (const part of segmenter.segment(text)) {
      pieces.push({
        segment: part.segment,
        isWordLike: Boolean(part.isWordLike),
      });
    }
    return pieces;
  }

  const pieces: WordSegmentPiece[] = [];
  const matches = text.match(FALLBACK_WORD_REGEX) ?? [text];
  for (const seg of matches) {
    pieces.push({
      segment: seg,
      isWordLike: !PUNCT_OR_SPACE_RE.test(seg),
    });
  }
  return pieces;
}

interface PlacedAlignedToken {
  start: number;
  end: number;
  token: TranslatedToken;
}

function findTokenMatchInRange(
  text: string,
  lowerText: string,
  surface: string,
  fromIdx: number,
): { idx: number; length: number } | null {
  if (!surface) {
    return null;
  }
  const exactIdx = text.indexOf(surface, fromIdx);
  if (exactIdx !== -1) {
    return { idx: exactIdx, length: surface.length };
  }
  const trimmed = surface.trim();
  if (!trimmed) {
    return null;
  }
  const trimmedIdx = text.indexOf(trimmed, fromIdx);
  if (trimmedIdx !== -1) {
    return { idx: trimmedIdx, length: trimmed.length };
  }
  const lowerIdx = lowerText.indexOf(trimmed.toLowerCase(), fromIdx);
  if (lowerIdx !== -1) {
    return { idx: lowerIdx, length: trimmed.length };
  }
  return null;
}

function overlapsPlaced(
  placed: readonly PlacedAlignedToken[],
  start: number,
  end: number,
): boolean {
  return placed.some((item) => start < item.end && end > item.start);
}

function placeTokensInTargetText(
  targetText: string,
  tokens: readonly TranslatedToken[],
): PlacedAlignedToken[] {
  const lowerText = targetText.toLowerCase();
  const placed: PlacedAlignedToken[] = [];
  const unplaced: TranslatedToken[] = [];
  let cursor = 0;

  // Pass 1: monotonic forward alignment for ordered LLM tokens.
  for (const token of tokens) {
    if (!token.surface) {
      continue;
    }
    const match = findTokenMatchInRange(targetText, lowerText, token.surface, cursor);
    if (match) {
      placed.push({
        start: match.idx,
        end: match.idx + match.length,
        token,
      });
      cursor = match.idx + match.length;
    } else {
      unplaced.push(token);
    }
  }

  // Pass 2: recover mis-ordered tokens in unclaimed non-overlapping slices.
  for (const token of unplaced) {
    let searchFrom = 0;
    while (searchFrom < targetText.length) {
      const match = findTokenMatchInRange(targetText, lowerText, token.surface, searchFrom);
      if (!match) {
        break;
      }
      const end = match.idx + match.length;
      if (!overlapsPlaced(placed, match.idx, end)) {
        placed.push({ start: match.idx, end, token });
        break;
      }
      searchFrom = match.idx + 1;
    }
  }

  placed.sort((a, b) => a.start - b.start);
  return placed;
}

function createWordElement(
  doc: Document,
  token: TranslatedToken,
  renderedSurface: string,
  containerEl: HTMLSpanElement,
  transform: SentenceTransform,
  readingMode: PinyinMode,
  options: ApplyDomOptions,
): HTMLSpanElement {
  const tokenEl = doc.createElement('span');
  const classes = ['inlay-word'];
  if (token.isLearningTarget) {
    classes.push('inlay-word-target');
    tokenEl.tabIndex = 0;
  }
  if (token.isDue) {
    classes.push('inlay-word-due');
    tokenEl.tabIndex = 0;
  }
  if (token.isKnown && !token.isLearningTarget && !token.isDue) {
    classes.push('inlay-token-known');
  }
  tokenEl.className = classes.join(' ');
  tokenEl.dataset.inlaySurface = renderedSurface;
  tokenEl.dataset.inlayLemma = token.lemma;
  tokenEl.dataset.inlayReading = token.reading;
  tokenEl.dataset.inlayGloss = token.gloss;
  tokenEl.dataset.inlayKnown = String(token.isKnown);
  tokenEl.dataset.inlayDue = String(token.isDue);
  tokenEl.dataset.inlayLearningTarget = String(token.isLearningTarget);
  tokenEl.dataset.inlaySentenceId = transform.sentenceId;

  const showReading =
    token.isLearningTarget || token.isDue
      ? Boolean(token.reading) && shouldShowReading(token.fsrsCard, readingMode)
      : Boolean(token.reading) && readingMode === 'always';

  tokenEl.appendChild(createReadingNode(doc, renderedSurface, token.reading, showReading));

  wordMetaMap.set(tokenEl, {
    word: token,
    sentenceWrapEl: containerEl,
    transform,
  });

  if (options.onHoverTarget || options.onLeaveTarget) {
    bindHoverHandlers(
      tokenEl,
      {
        kind: 'sentence_i1',
        element: containerEl,
        transform,
        focusedToken: token,
        isReverted: false,
      },
      options,
    );
  }

  return tokenEl;
}

function appendGapSegments(
  doc: Document,
  containerEl: HTMLSpanElement,
  gapText: string,
  transform: SentenceTransform,
  readingMode: PinyinMode,
  targetLang: TargetLang,
  nativeLang: NativeLang,
  options: ApplyDomOptions,
): void {
  if (!gapText) {
    return;
  }
  const ZH_SUFFIX_PARTICLES = new Set(['的', '了', '们', '吗', '呢', '吧', '啊']);
  const rawPieces = segmentGapText(gapText, targetLang);
  const pieces: WordSegmentPiece[] = [];
  for (const piece of rawPieces) {
    if (
      targetLang === 'zh' &&
      piece.isWordLike &&
      piece.segment.length >= 2 &&
      !lookupCommonWordGloss(piece.segment, targetLang, nativeLang)
    ) {
      const lastChar = piece.segment.charAt(piece.segment.length - 1);
      if (ZH_SUFFIX_PARTICLES.has(lastChar)) {
        const stem = piece.segment.slice(0, -1);
        pieces.push({ segment: stem, isWordLike: !PUNCT_OR_SPACE_RE.test(stem) });
        pieces.push({ segment: lastChar, isWordLike: true });
        continue;
      }
    }
    pieces.push(piece);
  }

  for (const piece of pieces) {
    if (!piece.segment) {
      continue;
    }
    if (!piece.isWordLike || PUNCT_OR_SPACE_RE.test(piece.segment)) {
      containerEl.appendChild(doc.createTextNode(piece.segment));
      continue;
    }

    const dictEntry = lookupCommonWordGloss(piece.segment, targetLang, nativeLang);
    const gapToken: TranslatedToken = {
      surface: piece.segment,
      lemma: piece.segment,
      reading: dictEntry?.reading ?? '',
      gloss: dictEntry?.gloss ?? '',
      isKnown: true,
      isDue: false,
      isLearningTarget: false,
      showInlineGloss: false,
    };

    containerEl.appendChild(
      createWordElement(
        doc,
        gapToken,
        piece.segment,
        containerEl,
        transform,
        readingMode,
        options,
      ),
    );
  }
}

function appendAlignedTokens(
  doc: Document,
  containerEl: HTMLSpanElement,
  targetText: string,
  tokens: readonly TranslatedToken[],
  transform: SentenceTransform,
  readingMode: PinyinMode,
  options: ApplyDomOptions,
): void {
  const effectiveTargetLang: TargetLang =
    options.targetLang ?? (KANA_CHAR_RE.test(targetText) ? 'ja' : 'zh');
  const effectiveNativeLang: NativeLang = options.nativeLang ?? 'en';

  const placed = placeTokensInTargetText(targetText, tokens);
  let cursor = 0;

  for (const item of placed) {
    if (item.start > cursor) {
      appendGapSegments(
        doc,
        containerEl,
        targetText.slice(cursor, item.start),
        transform,
        readingMode,
        effectiveTargetLang,
        effectiveNativeLang,
        options,
      );
    }

    const renderedSurface = targetText.slice(item.start, item.end);
    containerEl.appendChild(
      createWordElement(
        doc,
        item.token,
        renderedSurface,
        containerEl,
        transform,
        readingMode,
        options,
      ),
    );
    cursor = item.end;
  }

  if (cursor < targetText.length) {
    appendGapSegments(
      doc,
      containerEl,
      targetText.slice(cursor),
      transform,
      readingMode,
      effectiveTargetLang,
      effectiveNativeLang,
      options,
    );
  }
}

function createWordPhraseSpan(
  doc: Document,
  replacement: SpanReplacement,
  readingMode: PinyinMode,
  options: ApplyDomOptions,
): HTMLSpanElement {
  const span = doc.createElement('span');
  const phraseTokens = replacement.tokens;
  const hasPhraseTokens = Boolean(phraseTokens && phraseTokens.length > 0);

  if (hasPhraseTokens && phraseTokens) {
    const hasTokenDue = phraseTokens.some((tok) => tok.isDue);
    span.className =
      replacement.isDue && !hasTokenDue
        ? 'inlay-token inlay-phrase-wrap inlay-token-due'
        : 'inlay-token inlay-phrase-wrap';
  } else {
    span.className = replacement.isDue ? 'inlay-token inlay-token-due' : 'inlay-token';
  }

  span.tabIndex = 0;
  span.dataset.inlaySpanId = replacement.spanId;
  span.dataset.inlayLemma = replacement.lemma;
  span.dataset.inlayReading = replacement.reading;
  span.dataset.inlayGloss = replacement.gloss;
  span.dataset.inlaySource = replacement.matchedText;
  span.setAttribute('aria-label', `${replacement.replacementText} (${replacement.gloss})`);

  if (hasPhraseTokens && phraseTokens) {
    const phraseTransform: SentenceTransform = {
      sentenceId: replacement.spanId,
      sourceSentence: replacement.matchedText,
      targetSentence: replacement.replacementText,
      style: 'literal',
      triageScore: replacement.confidence,
      unknownCount: phraseTokens.filter((t) => !t.isKnown).length,
      learningTargetCount: phraseTokens.filter((t) => t.isLearningTarget).length,
      hasDueWord: replacement.isDue || phraseTokens.some((t) => t.isDue),
      usedFallbackGloss: !replacement.usedAi,
      tokens: phraseTokens,
      cacheHit: false,
    };
    appendAlignedTokens(
      doc,
      span,
      replacement.replacementText,
      phraseTokens,
      phraseTransform,
      readingMode,
      options,
    );
  } else {
    const showReading = shouldShowReading(replacement.fsrsCard, readingMode);
    span.appendChild(
      createReadingNode(doc, replacement.replacementText, replacement.reading, showReading),
    );
  }

  targetStateMap.set(span, {
    kind: 'word_phrase',
    element: span,
    replacement,
    isReverted: false,
    savedNodes: null,
    originalNodes: null,
  });

  if (options.onHoverTarget || options.onLeaveTarget) {
    bindHoverHandlers(
      span,
      {
        kind: 'word_phrase',
        element: span,
        replacement,
        isReverted: false,
      },
      options,
    );
  }
  return span;
}

/**
 * Applies Word/Phrase replacements onto `block`, preserving inline formatting tags and
 * skipping protected elements (`<code>`, `<pre>`, `[contenteditable]`, etc.).
 * Safely no-ops if `block` was detached mid-flight by an SPA re-render.
 */
export function applyWordPhraseBlock(
  block: Element,
  replacements: readonly SpanReplacement[],
  readingMode: PinyinMode,
  options: ApplyDomOptions = {},
): boolean {
  if (!block.isConnected) {
    return false;
  }

  const doc = block.ownerDocument;
  ensureInlayStyles(doc);
  snapshotBlockIfNeeded(block);
  restoreFromSnapshotWithoutClearing(block);

  if (replacements.length === 0) {
    return true;
  }

  const initialIndex = buildNormalizedIndex(block);
  if (!initialIndex.normalized) {
    return true;
  }

  // Sort descending so earlier replacements keep later node offsets intact.
  const ordered = [...replacements].sort((a, b) => b.start - a.start);

  for (const rep of ordered) {
    if (!block.isConnected) {
      return false;
    }

    const { normalized, segments } = buildNormalizedIndex(block);
    if (!normalized) {
      break;
    }

    let startNorm = rep.start;
    let endNorm = rep.end;
    const sliced = normalized.slice(startNorm, endNorm);

    if (sliced !== rep.matchedText && rep.matchedText.length > 0) {
      const searchStart = Math.max(0, rep.start - 16);
      let fallbackIdx = normalized.indexOf(rep.matchedText, searchStart);
      if (fallbackIdx === -1) {
        fallbackIdx = normalized.indexOf(rep.matchedText);
      }
      if (fallbackIdx === -1) {
        continue;
      }
      startNorm = fallbackIdx;
      endNorm = fallbackIdx + rep.matchedText.length;
    }

    const domRange = resolveNormRange(segments, startNorm, endNorm);
    if (!domRange) {
      continue;
    }

    if (rangeIntersectsProtectedElement(block, domRange.start, domRange.end)) {
      continue;
    }
    if (rangeCrossesAnchorBoundary(block, domRange.start, domRange.end)) {
      continue;
    }

    const tokenSpan = createWordPhraseSpan(doc, rep, readingMode, options);
    let originalNodes: Node[];

    if (domRange.start.node === domRange.end.node) {
      const textNode = domRange.start.node;
      const parent = textNode.parentNode;
      if (!parent) continue;

      const before = textNode.data.slice(0, domRange.start.offset);
      const matchedSlice = textNode.data.slice(domRange.start.offset, domRange.end.offset);
      const after = textNode.data.slice(domRange.end.offset);
      originalNodes = [doc.createTextNode(matchedSlice)];
      const frag = doc.createDocumentFragment();
      if (before) {
        frag.appendChild(doc.createTextNode(before));
      }
      frag.appendChild(tokenSpan);
      if (after) {
        frag.appendChild(doc.createTextNode(after));
      }
      parent.replaceChild(frag, textNode);
    } else {
      const range = doc.createRange();
      range.setStart(domRange.start.node, domRange.start.offset);
      range.setEnd(domRange.end.node, domRange.end.offset);
      const extracted = range.extractContents();
      originalNodes = Array.from(extracted.childNodes);
      range.insertNode(tokenSpan);
    }

    const wpState = targetStateMap.get(tokenSpan);
    if (wpState) {
      wpState.originalNodes = originalNodes;
    }
  }

  return true;
}

function createSentenceWrapper(
  doc: Document,
  transform: SentenceTransform,
  readingMode: PinyinMode,
  options: ApplyDomOptions,
): HTMLSpanElement {
  const wrap = doc.createElement('span');
  wrap.className =
    transform.style === 'simplify'
      ? 'inlay-sentence-wrap inlay-sentence-simplify'
      : 'inlay-sentence-wrap';
  wrap.dataset.inlaySentenceId = transform.sentenceId;
  wrap.dataset.inlayStyle = transform.style;
  wrap.dataset.inlaySourceSentence = transform.sourceSentence;
  wrap.dataset.inlayTargetSentence = transform.targetSentence;
  wrap.dataset.inlayTriageScore = String(transform.triageScore);

  appendAlignedTokens(
    doc,
    wrap,
    transform.targetSentence,
    transform.tokens,
    transform,
    readingMode,
    options,
  );

  targetStateMap.set(wrap, {
    kind: 'sentence_i1',
    element: wrap,
    transform,
    isReverted: false,
    savedNodes: null,
    originalNodes: null,
    hadTabIndex: false,
  });

  if (options.onHoverTarget || options.onLeaveTarget) {
    bindHoverHandlers(
      wrap,
      {
        kind: 'sentence_i1',
        element: wrap,
        transform,
        isReverted: false,
      },
      options,
    );
  }

  return wrap;
}

/**
 * Returns the stored per-word and enclosing-sentence metadata for an `.inlay-word` element.
 */
export function getWordMetadata(el: HTMLElement): WordNodeMeta | null {
  return wordMetaMap.get(el) ?? null;
}

/**
 * Resolves the active `OverlayTargetPayload` for an `.inlay-word`, `.inlay-token`, or `.inlay-reverted` element.
 */
export function getOverlayTargetPayload(el: HTMLElement): OverlayTargetPayload | null {
  const wordMeta = wordMetaMap.get(el);
  if (wordMeta) {
    const wrapState = targetStateMap.get(wordMeta.sentenceWrapEl);
    if (wrapState && wrapState.kind === 'sentence_i1') {
      wrapState.lastFocusedToken = wordMeta.word;
      return {
        kind: 'sentence_i1',
        element: wordMeta.sentenceWrapEl,
        transform: wordMeta.transform,
        focusedToken: wordMeta.word,
        isReverted: wrapState.isReverted,
      };
    }
    return {
      kind: 'sentence_i1',
      element: wordMeta.sentenceWrapEl,
      transform: wordMeta.transform,
      focusedToken: wordMeta.word,
      isReverted: wordMeta.sentenceWrapEl.classList.contains('inlay-reverted'),
    };
  }

  const state = targetStateMap.get(el);
  if (!state) {
    return null;
  }
  if (state.kind === 'word_phrase') {
    return {
      kind: 'word_phrase',
      element: state.element,
      replacement: state.replacement,
      isReverted: state.isReverted,
    };
  }
  return {
    kind: 'sentence_i1',
    element: state.element,
    transform: state.transform,
    ...(state.lastFocusedToken ? { focusedToken: state.lastFocusedToken } : {}),
    isReverted: state.isReverted,
  };
}

/**
 * Toggles an individual Word/Phrase span (`.inlay-token`) or Sentence wrapper (`.inlay-sentence-wrap`)
 * between its Translated DOM and Original source text in-place without re-calling AI.
 */
export function toggleTargetOriginal(el: HTMLElement): ToggleOriginalResult | null {
  const wordMeta = wordMetaMap.get(el);
  let targetEl: HTMLElement = el;
  if (wordMeta) {
    const wrapState = targetStateMap.get(wordMeta.sentenceWrapEl);
    if (wrapState && wrapState.kind === 'sentence_i1') {
      wrapState.lastFocusedToken = wordMeta.word;
    }
    targetEl = wordMeta.sentenceWrapEl;
  } else if (!targetStateMap.has(el)) {
    const closest = el.closest('.inlay-token, .inlay-sentence-wrap');
    if (!(closest instanceof HTMLElement)) {
      return null;
    }
    targetEl = closest;
  }

  if (!targetEl.isConnected) {
    return null;
  }

  const state = targetStateMap.get(targetEl);
  if (!state) {
    return null;
  }

  const doc = targetEl.ownerDocument;
  if (!state.isReverted) {
    state.savedNodes = Array.from(targetEl.childNodes);
    state.isReverted = true;
    targetEl.classList.add('inlay-reverted');
    targetEl.dataset.inlayReverted = 'true';

    if (state.kind === 'word_phrase') {
      if (state.originalNodes && state.originalNodes.length > 0) {
        targetEl.replaceChildren(...state.originalNodes.map((n) => n.cloneNode(true)));
      } else {
        targetEl.replaceChildren(doc.createTextNode(state.replacement.matchedText));
      }
      targetEl.setAttribute('aria-label', `${state.replacement.matchedText} (original text)`);
    } else {
      state.hadTabIndex = targetEl.hasAttribute('tabindex');
      targetEl.tabIndex = 0;
      if (state.originalNodes && state.originalNodes.length > 0) {
        targetEl.replaceChildren(...state.originalNodes.map((n) => n.cloneNode(true)));
      } else {
        targetEl.replaceChildren(doc.createTextNode(state.transform.sourceSentence));
      }
      targetEl.setAttribute('aria-label', `${state.transform.sourceSentence} (original sentence)`);
    }
  } else {
    state.isReverted = false;
    targetEl.classList.remove('inlay-reverted');
    delete targetEl.dataset.inlayReverted;
    if (state.savedNodes) {
      targetEl.replaceChildren(...state.savedNodes);
      state.savedNodes = null;
    }

    if (state.kind === 'word_phrase') {
      targetEl.setAttribute(
        'aria-label',
        `${state.replacement.replacementText} (${state.replacement.gloss})`,
      );
    } else {
      if (!state.hadTabIndex) {
        targetEl.removeAttribute('tabindex');
      }
      targetEl.removeAttribute('aria-label');
    }
  }

  const payload = getOverlayTargetPayload(targetEl);
  if (!payload) {
    return null;
  }
  return {
    isReverted: state.isReverted,
    targetEl,
    payload,
  };
}

/**
 * Applies Sentence `i+1` / Paragraph transforms onto `block` as pure inline spans,
 * preserving 100% of `targetSentence` punctuation and particles while keeping protected tags intact.
 */
export function applySentenceBlock(
  block: Element,
  transforms: readonly SentenceTransform[],
  readingMode: PinyinMode,
  options: ApplyDomOptions = {},
): boolean {
  if (!block.isConnected) {
    return false;
  }

  const doc = block.ownerDocument;
  ensureInlayStyles(doc);
  snapshotBlockIfNeeded(block);
  restoreFromSnapshotWithoutClearing(block);

  if (transforms.length === 0) {
    return true;
  }

  const matches: { start: number; end: number; transform: SentenceTransform }[] = [];
  const { normalized } = buildNormalizedIndex(block);

  let cursor = 0;
  for (const transform of transforms) {
    const cleanSource = transform.sourceSentence.replace(/\s+/g, ' ').trim();
    if (!cleanSource) continue;
    let idx = normalized.indexOf(cleanSource, cursor);
    if (idx === -1) {
      idx = normalized.indexOf(cleanSource);
    }
    if (idx !== -1) {
      matches.push({ start: idx, end: idx + cleanSource.length, transform });
      cursor = idx + cleanSource.length;
    }
  }

  // Replace matched sentences from end to start so offsets stay valid.
  matches.sort((a, b) => b.start - a.start);

  for (const item of matches) {
    if (!block.isConnected) {
      return false;
    }
    const latestIndex = buildNormalizedIndex(block);
    const domRange = resolveNormRange(latestIndex.segments, item.start, item.end);
    if (!domRange) {
      continue;
    }
    if (rangeIntersectsProtectedElement(block, domRange.start, domRange.end)) {
      continue;
    }

    const sentence = doc.createRange();
    sentence.setStart(domRange.start.node, domRange.start.offset);
    sentence.setEnd(domRange.end.node, domRange.end.offset);
    const plan = planSentenceReplacement(block, sentence);
    if (plan.kind === 'skip') {
      continue;
    }
    const { range } = plan;

    const wrapper = createSentenceWrapper(doc, item.transform, readingMode, options);
    if (plan.wrapIn) {
      const linkCopy = plan.wrapIn.cloneNode(false) as HTMLAnchorElement;
      linkCopy.replaceChildren(...Array.from(wrapper.childNodes));
      wrapper.appendChild(linkCopy);
    }
    let originalNodes: Node[];

    if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
      // The sentence is part of one text node: split that node around it.
      const textNode = range.startContainer as Text;
      const parent = textNode.parentNode;
      if (!parent) continue;
      const before = textNode.data.slice(0, range.startOffset);
      const matchedSlice = textNode.data.slice(range.startOffset, range.endOffset);
      const after = textNode.data.slice(range.endOffset);
      originalNodes = [doc.createTextNode(matchedSlice)];
      const frag = doc.createDocumentFragment();
      if (before) frag.appendChild(doc.createTextNode(before));
      frag.appendChild(wrapper);
      if (after) frag.appendChild(doc.createTextNode(after));
      parent.replaceChild(frag, textNode);
    } else {
      originalNodes = Array.from(range.extractContents().childNodes);
      range.insertNode(wrapper);
    }

    const wrapState = targetStateMap.get(wrapper);
    if (wrapState) {
      wrapState.originalNodes = originalNodes;
    }
  }

  return true;
}

function markWordElementKnown(
  el: HTMLElement,
  readingMode: PinyinMode,
): void {
  el.classList.remove(
    'inlay-token-due',
    'inlay-word-due',
    'inlay-target-token',
    'inlay-word-target',
  );
  el.classList.add('inlay-token-known');
  el.dataset.inlayKnown = 'true';
  el.dataset.inlayDue = 'false';
  el.dataset.inlayLearningTarget = 'false';

  const meta = wordMetaMap.get(el);
  if (meta) {
    meta.word.isKnown = true;
    meta.word.isDue = false;
    meta.word.isLearningTarget = false;
  }

  if (readingMode !== 'always') {
    const rubies = el.querySelectorAll('ruby');
    for (const ruby of rubies) {
      for (const rt of ruby.querySelectorAll('rt')) {
        rt.remove();
      }
      const text = ruby.textContent ?? '';
      ruby.replaceWith(el.ownerDocument.createTextNode(text));
    }
  }
}

/**
 * Immediately updates all live DOM occurrences of `lemma` when the user marks it Known:
 * removes learning-target / due highlights and fades/hides Pinyin or Furigana readings.
 */
export function markLemmaKnownLive(
  lemma: string,
  readingMode: PinyinMode = 'auto',
  root: ParentNode = document,
): number {
  const trimmed = lemma.trim();
  if (!trimmed) {
    return 0;
  }

  const candidates = root.querySelectorAll<HTMLElement>(
    '.inlay-token[data-inlay-lemma], .inlay-word[data-inlay-lemma], .inlay-sentence-token[data-inlay-lemma]',
  );

  let updatedCount = 0;
  for (const el of candidates) {
    if (el.dataset.inlayLemma !== trimmed) {
      continue;
    }
    markWordElementKnown(el, readingMode);
    updatedCount += 1;
  }

  // Also update detached translated nodes stored inside reverted wrappers.
  const revertedWraps = root.querySelectorAll<HTMLElement>(
    '.inlay-sentence-wrap.inlay-reverted, .inlay-token.inlay-reverted',
  );
  for (const wrap of revertedWraps) {
    const state = targetStateMap.get(wrap);
    if (!state || !state.savedNodes) {
      continue;
    }
    for (const node of state.savedNodes) {
      if (node instanceof HTMLElement) {
        if (node.dataset.inlayLemma === trimmed) {
          markWordElementKnown(node, readingMode);
          updatedCount += 1;
        }
        for (const child of node.querySelectorAll<HTMLElement>('.inlay-word[data-inlay-lemma]')) {
          if (child.dataset.inlayLemma === trimmed) {
            markWordElementKnown(child, readingMode);
            updatedCount += 1;
          }
        }
      }
    }
  }

  return updatedCount;
}

/**
 * Temporarily flips all active non-reverted immersion spans on the page to their original text
 * when `active` is true (Hold Option/Alt peek), and restores the exact translated DOM nodes when
 * `active` is false. User-toggled `.inlay-reverted` spans are left untouched.
 */
export function setAltPeekActive(active: boolean, doc: Document = document): number {
  let count = 0;

  if (active) {
    const targets = doc.querySelectorAll<HTMLElement>('.inlay-sentence-wrap, .inlay-token');
    for (const el of targets) {
      const state = targetStateMap.get(el);
      if (!state || state.isReverted || el.classList.contains('inlay-alt-peek')) {
        continue;
      }
      altPeekSavedNodes.set(el, Array.from(el.childNodes));
      el.classList.add('inlay-alt-peek');
      el.dataset.inlayAltPeek = 'true';
      if (state.originalNodes && state.originalNodes.length > 0) {
        el.replaceChildren(...state.originalNodes.map((n) => n.cloneNode(true)));
      } else {
        const originalText =
          state.kind === 'word_phrase'
            ? state.replacement.matchedText
            : state.transform.sourceSentence;
        el.replaceChildren(doc.createTextNode(originalText));
      }
      count += 1;
    }
    return count;
  }

  const peeking = doc.querySelectorAll<HTMLElement>('.inlay-alt-peek');
  for (const el of peeking) {
    el.classList.remove('inlay-alt-peek');
    delete el.dataset.inlayAltPeek;
    const saved = altPeekSavedNodes.get(el);
    if (saved) {
      el.replaceChildren(...saved);
      altPeekSavedNodes.delete(el);
    }
    count += 1;
  }
  return count;
}

/**
 * Restores a single previously modified block to its exact original child nodes.
 */
export function revertBlock(block: Element): boolean {
  const snapshot = originalSnapshots.get(block);
  if (!snapshot) {
    return false;
  }
  if (block.isConnected) {
    block.replaceChildren(...snapshot.map((node) => node.cloneNode(true)));
  }
  originalSnapshots.delete(block);
  activeBlocks.delete(block);
  return true;
}

/**
 * Removes disconnected elements from `activeBlocks` and `originalSnapshots` to prevent SPA memory leaks.
 */
export function pruneDisconnectedBlocks(): number {
  let pruned = 0;
  for (const block of [...activeBlocks]) {
    if (!block.isConnected) {
      originalSnapshots.delete(block);
      activeBlocks.delete(block);
      pruned += 1;
    }
  }
  return pruned;
}

/**
 * Restores every modified block across the page to its exact original DOM state and cleans up `#inlay-styles`.
 */
export function revertAll(doc: Document = document): number {
  let count = 0;
  for (const block of [...activeBlocks]) {
    if (revertBlock(block)) {
      count += 1;
    }
  }
  const styleEl = doc.getElementById(INLAY_STYLE_ID);
  if (styleEl) {
    styleEl.remove();
  }
  return count;
}
