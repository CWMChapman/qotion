// Stored positions (base64url Yjs relative positions) and the one-walk table that places block offsets in the
// ProseMirror doc. A block offset from the core flattener equals the ProseMirror offset
// inside the block's content node (an atom or hard break is one unit in both), so no y-prosemirror walk is needed.
import { DOC_FRAGMENT, type YRelPos } from "@tn/core/contracts";
import { fromOffset, type FlatBlock } from "@tn/core/domain";
import * as Y from "yjs";

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Null for bad bytes, a position naming nothing, or a root type other than the page body. */
export function decodePosition(position: YRelPos): Y.RelativePosition | null {
  try {
    const decoded = Y.decodeRelativePosition(fromBase64Url(position.b64));
    if (decoded.tname !== null) return decoded.tname === DOC_FRAGMENT ? decoded : null;
    return decoded.item === null && decoded.type === null ? null : decoded;
  } catch {
    return null;
  }
}

/** A block offset as a stored position: `start` sticks to the next character (assoc 0), `end` to the previous (-1). */
export function encodePoint(block: FlatBlock, offset: number, side: "start" | "end"): YRelPos | null {
  const position = fromOffset(block, offset, side);
  if (!position || !(position.type instanceof Y.AbstractType)) return null;
  const relative = Y.createRelativePositionFromTypeIndex(position.type, position.index, side === "start" ? 0 : -1);
  return { fmt: "y13", b64: toBase64Url(Y.encodeRelativePosition(relative)) };
}

/** The parts of a ProseMirror node the table reads. */
export interface PmNodeLike {
  readonly type: { readonly name: string };
  readonly attrs: Readonly<Record<string, unknown>>;
  readonly nodeSize: number;
  readonly firstChild: PmNodeLike | null;
  readonly content: { readonly size: number };
  descendants(visit: (node: PmNodeLike, pos: number) => void): void;
}

export interface PmBlock {
  blockId: string;
  /** Position and size of the `blockContainer`. */
  pos: number;
  size: number;
  /** The content node's own range (for a node decoration). */
  nodeFrom: number;
  nodeTo: number;
  /** Position of block offset 0. */
  start: number;
  /** Position of the last block offset. */
  end: number;
  /** The same two positions for each table cell, in document order; empty for other blocks. */
  cells: TextSpan[];
}

export interface TextSpan {
  start: number;
  end: number;
}

function cellSpans(content: PmNodeLike, nodeFrom: number): TextSpan[] {
  if (content.type.name !== "table") return [];
  const spans: TextSpan[] = [];
  content.descendants((node, pos) => {
    if (node.type.name !== "tableParagraph") return;
    // `pos` counts from the table's first child; one step into the table, one into the paragraph.
    const start = nodeFrom + 1 + pos + 1;
    spans.push({ start, end: start + node.content.size });
  });
  return spans;
}

/** Where the offsets of a flat block (or of one table cell) sit; undefined while ProseMirror lacks it. */
export function textSpan(table: ReadonlyMap<string, PmBlock>, block: FlatBlock): TextSpan | undefined {
  const pm = table.get(block.blockId);
  return block.cell === undefined ? pm : pm?.cells[block.cell];
}

const tables = new WeakMap<PmNodeLike, ReadonlyMap<string, PmBlock>>();

/** Every block of a ProseMirror doc in document order, walked once per immutable doc. */
export function pmBlocks(doc: PmNodeLike): ReadonlyMap<string, PmBlock> {
  const cached = tables.get(doc);
  if (cached) return cached;
  const table = new Map<string, PmBlock>();
  doc.descendants((node, pos) => {
    const id = node.attrs["id"];
    const content = node.firstChild;
    if (node.type.name !== "blockContainer" || typeof id !== "string" || !content) return;
    const nodeFrom = pos + 1;
    const start = nodeFrom + 1;
    table.set(id, {
      blockId: id,
      pos,
      size: node.nodeSize,
      nodeFrom,
      nodeTo: nodeFrom + content.nodeSize,
      start,
      end: start + content.content.size,
      cells: cellSpans(content, nodeFrom),
    });
  });
  tables.set(doc, table);
  return table;
}
