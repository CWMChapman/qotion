// The one canonical reading of a page body's block text. Web quotes, server verification, MCP
// quote search and healing all go through it. Pure: it reads the Y tree structurally and never imports yjs.
// Offsets are UTF-16 code units.
import type { BlockType } from "../../contracts/doc/schema.ts";

/** Satisfied by Y.XmlFragment, Y.XmlElement (nodeName, toArray) and Y.XmlText (toDelta). */
export interface YXmlLike {
  readonly nodeName?: string;
  getAttribute?(name: string): unknown;
  toArray?(): unknown[];
  toDelta?(): unknown;
}

export type FlatRunKind = "text" | "atom" | "break";

export interface FlatRun {
  start: number;
  length: number;
  kind: FlatRunKind;
  /** The Y.XmlText for text; the content element for atoms and breaks. */
  ref: YXmlLike;
  /** Child index inside the content element. */
  refIndex: number;
}

export interface FlatBlock {
  blockId: string;
  index: number;
  text: string;
  runs: FlatRun[];
  /** The inline content element; null for a non-text block. An empty text block has it and no runs. */
  content: YXmlLike | null;
  /**
   * Set on the text of one table cell: the cell's place in the table, in document order. It shares the table's
   * `blockId` and follows the table's own (non-text) entry, so a block id names that entry first.
   */
  cell?: number;
}

export interface YPosition {
  type: YXmlLike;
  index: number;
}

const ATOM_CHAR = "￼";
const BREAK_CHAR = " ";
// Allowlist: a block type not listed here (including one added later) is non-text, so it gets block anchors only.
const INLINE_CONTENT_BLOCKS: ReadonlySet<string> = new Set<BlockType>([
  "paragraph",
  "heading",
  "quote",
  "callout",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "codeBlock",
]);

function isNode(value: unknown): value is YXmlLike {
  return typeof value === "object" && value !== null;
}

function childrenOf(node: YXmlLike): YXmlLike[] {
  return node.toArray?.().filter(isNode) ?? [];
}

function textOf(node: YXmlLike): string {
  const delta = node.toDelta?.();
  if (!Array.isArray(delta)) return "";
  let text = "";
  for (const op of delta) {
    const insert: unknown = isNode(op) && "insert" in op ? op.insert : undefined;
    if (insert !== undefined) text += typeof insert === "string" ? insert : ATOM_CHAR;
  }
  return text;
}

function flatBlock(blockId: string, index: number, content: YXmlLike | undefined): FlatBlock {
  if (!content?.nodeName || !INLINE_CONTENT_BLOCKS.has(content.nodeName)) {
    return { blockId, index, text: "", runs: [], content: null };
  }
  return textBlock(blockId, index, content);
}

function textBlock(blockId: string, index: number, content: YXmlLike): FlatBlock {
  let text = "";
  const runs: FlatRun[] = [];
  childrenOf(content).forEach((child, refIndex) => {
    const kind: FlatRunKind = child.toDelta ? "text" : child.nodeName === "hardBreak" ? "break" : "atom";
    const part = kind === "text" ? textOf(child) : kind === "break" ? BREAK_CHAR : ATOM_CHAR;
    runs.push({ start: text.length, length: part.length, kind, ref: kind === "text" ? child : content, refIndex });
    text += part;
  });
  return { blockId, index, text, runs, content };
}

/** The inline content element of every table cell: table, rows, cells, one `tableParagraph` each. */
function cellContents(node: YXmlLike): YXmlLike[] {
  return childrenOf(node).flatMap((child) => (child.nodeName === "tableParagraph" ? [child] : cellContents(child)));
}

/** Every block in document pre-order (a block, then its table cells, then its nested children, which are not part of its text). */
export function flattenBlocks(fragment: YXmlLike): FlatBlock[] {
  const blocks: FlatBlock[] = [];
  const visit = (node: YXmlLike): void => {
    const children = childrenOf(node);
    if (node.nodeName !== "blockContainer") {
      children.forEach(visit);
      return;
    }
    const id = node.getAttribute?.("id");
    const content = children.find((child) => child.nodeName !== "blockGroup" && !child.toDelta);
    if (typeof id === "string") {
      blocks.push(flatBlock(id, blocks.length, content));
      if (content?.nodeName === "table") {
        cellContents(content).forEach((cell, at) => blocks.push({ ...textBlock(id, blocks.length, cell), cell: at }));
      }
    }
    children.filter((child) => child.nodeName === "blockGroup").forEach(visit);
  };
  visit(fragment);
  return blocks;
}

/** `(Y type, index)` to a block-text offset; null when the type is not mapped in this block. */
export function toOffset(block: FlatBlock, type: YXmlLike, index: number): number | null {
  if (index < 0) return null;
  if (type === block.content) {
    // Element positions count children: index i is "before child i".
    const next = block.runs[index];
    if (next) return next.start;
    return index === block.runs.length ? block.text.length : null;
  }
  const run = block.runs.find((candidate) => candidate.ref === type);
  return run && index <= run.length ? run.start + index : null;
}

/** A block-text offset to `(Y type, index)`. At a run boundary "start" takes the following run, "end" the preceding. */
export function fromOffset(block: FlatBlock, offset: number, side: "start" | "end"): YPosition | null {
  if (offset < 0 || offset > block.text.length) return null;
  const filled = block.runs.filter((run) => run.length > 0);
  const inside = filled.find((run) =>
    side === "start" ? offset >= run.start && offset < run.start + run.length : offset > run.start && offset <= run.start + run.length,
  );
  // No run on the wanted side: the very start or very end of the block.
  const run = inside ?? (offset === 0 ? filled[0] : filled[filled.length - 1]);
  if (!run) return block.content ? { type: block.content, index: 0 } : null;
  const within = offset - run.start;
  return { type: run.ref, index: run.kind === "text" ? within : run.refIndex + within };
}

const QUOTE_MAX = 500;
const TRUNCATED_HALF = 240;
const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** The stored quote of a selection: long text keeps its head and tail, never half of a surrogate pair. */
export function truncateQuote(text: string): { quote: string; quoteTruncated?: true } {
  if (text.length <= QUOTE_MAX) return { quote: text };
  const headEnd = isHighSurrogate(text.charCodeAt(TRUNCATED_HALF - 1)) ? TRUNCATED_HALF - 1 : TRUNCATED_HALF;
  const tail = text.length - TRUNCATED_HALF;
  const tailStart = isLowSurrogate(text.charCodeAt(tail)) ? tail + 1 : tail;
  return { quote: `${text.slice(0, headEnd)}…${text.slice(tailStart)}`, quoteTruncated: true };
}

/** Display form of a stored quote or block text (panel, popover, inbox, activity feed, MCP output). */
export function quoteForDisplay(quote: string): string {
  return quote.replaceAll(ATOM_CHAR, "@…").replaceAll(BREAK_CHAR, " ");
}
