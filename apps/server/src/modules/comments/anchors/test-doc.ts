// Test helper: real server page bodies and positions in them.
import type { YRelPos } from "@tn/core/contracts";
import * as Y from "yjs";
import { blocksToYDoc } from "../../content/index.ts";
import { encodePoint, readDocText } from "./doc-text.ts";

export const paragraphs = (...blocks: [id: string, content: string][]): Y.Doc =>
  blocksToYDoc(blocks.map(([id, content]) => ({ id, type: "paragraph" as const, content })));

export function blockOf(doc: Y.Doc, blockId: string) {
  const block = readDocText(doc).blocks.find((candidate) => candidate.blockId === blockId);
  if (!block) throw new Error(`no block ${blockId}`);
  return block;
}

export function point(doc: Y.Doc, at: [blockId: string, offset: number], side: "start" | "end"): YRelPos {
  const [blockId, offset] = at;
  const position = encodePoint(blockOf(doc, blockId), offset, side);
  if (!position) throw new Error("no position");
  return position;
}

/** The anchor positions around `quote` inside one block. */
export function around(doc: Y.Doc, blockId: string, quote: string) {
  const at = blockOf(doc, blockId).text.indexOf(quote);
  if (at < 0) throw new Error(`no ${quote}`);
  return { start: point(doc, [blockId, at], "start"), end: point(doc, [blockId, at + quote.length], "end") };
}

export function xmlText(doc: Y.Doc, blockId: string): Y.XmlText {
  const ref = blockOf(doc, blockId).runs[0]?.ref;
  if (!(ref instanceof Y.XmlText)) throw new Error("no text");
  return ref;
}

/** Removes the block's container from its group. */
export function deleteBlock(doc: Y.Doc, blockId: string): void {
  const container = blockOf(doc, blockId).content;
  if (!(container instanceof Y.XmlElement)) throw new Error("no element");
  const block = container.parent;
  const group = block?.parent;
  if (!(block instanceof Y.XmlElement) || !(group instanceof Y.XmlElement)) throw new Error("no group");
  group.delete(group.toArray().indexOf(block), 1);
}

export function fork(doc: Y.Doc): Y.Doc {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  return copy;
}
