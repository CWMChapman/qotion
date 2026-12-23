// A server Y.Doc read the way comment anchors need it: block texts through the one core flattener, and a stored
// relative position turned into a block offset.
import { DOC_FRAGMENT, type YRelPos } from "@tn/core/contracts";
import { flattenBlocks, fromOffset, toOffset, type FlatBlock, type HealPoint } from "@tn/core/domain";
import * as Y from "yjs";

export type DocText = { doc: Y.Doc; blocks: FlatBlock[] };

/** Why a position cannot be placed. `pending`: the doc has not received the update that holds it yet. */
export type Unplaced = "invalid" | "pending" | "gone";

export type PointState = { state: "ok"; point: HealPoint } | { state: Unplaced };

export type RangeState =
  | { state: "ok"; from: HealPoint; to: HealPoint; text: string }
  | { state: Unplaced | "collapsed" };

export function readDocText(doc: Y.Doc): DocText {
  return { doc, blocks: flattenBlocks(doc.getXmlFragment(DOC_FRAGMENT)) };
}

function decode(position: YRelPos): Y.RelativePosition | null {
  try {
    const decoded = Y.decodeRelativePosition(Buffer.from(position.b64, "base64url"));
    // A position names an item, a root type or a nested type; a root type must be the page body.
    if (decoded.tname !== null) return decoded.tname === DOC_FRAGMENT ? decoded : null;
    return decoded.item === null && decoded.type === null ? null : decoded;
  } catch {
    return null;
  }
}

/** yjs still answers `{ type, index: 0 }` for a type that is deleted but not yet collected. */
function liveness(type: Y.AbstractType<unknown>, doc: Y.Doc): "live" | "gone" | "invalid" {
  let current = type;
  while (current._item !== null) {
    if (current._item.deleted) return "gone";
    const parent = current._item.parent;
    if (!(parent instanceof Y.AbstractType)) return "gone";
    current = parent;
  }
  return current === doc.getXmlFragment(DOC_FRAGMENT) ? "live" : "invalid";
}

function pointOf(blocks: readonly FlatBlock[], type: Y.AbstractType<unknown>, index: number): HealPoint | null {
  // Only element and text types can hold block text.
  if (!(type instanceof Y.XmlText || type instanceof Y.XmlElement)) return null;
  for (const block of blocks) {
    const offset = toOffset(block, type, index);
    if (offset !== null) return { blockIdx: block.index, offset };
  }
  return null;
}

export function resolvePoint({ doc, blocks }: DocText, position: YRelPos): PointState {
  const decoded = decode(position);
  if (!decoded) return { state: "invalid" };
  const anchorId = decoded.item ?? decoded.type;
  if (anchorId && Y.getState(doc.store, anchorId.client) <= anchorId.clock) return { state: "pending" };
  try {
    const absolute = Y.createAbsolutePositionFromRelativePosition(decoded, doc);
    if (!absolute) return { state: "gone" };
    const alive = liveness(absolute.type, doc);
    if (alive !== "live") return { state: alive };
    const point = pointOf(blocks, absolute.type, absolute.index);
    return point ? { state: "ok", point } : { state: "gone" };
  } catch {
    // Well-formed bytes that name something that is not a type.
    return { state: "invalid" };
  }
}

/** Block texts from `from` to `to`, joined by a newline. */
export function textBetween(blocks: readonly FlatBlock[], from: HealPoint, to: HealPoint): string {
  const covered = blocks.slice(from.blockIdx, to.blockIdx + 1);
  const joined = covered.map((block) => block.text).join("\n");
  const tail = covered.at(-1)?.text.length ?? 0;
  return joined.slice(from.offset, joined.length - tail + to.offset);
}

const WORST_FIRST = ["invalid", "pending", "gone"] as const;

export function resolveRange(text: DocText, range: { start: YRelPos; end: YRelPos }): RangeState {
  const start = resolvePoint(text, range.start);
  const end = resolvePoint(text, range.end);
  if (start.state !== "ok" || end.state !== "ok") {
    const failed = WORST_FIRST.find((state) => start.state === state || end.state === state);
    return { state: failed ?? "invalid" };
  }
  const { point: from } = start;
  const { point: to } = end;
  const collapsed = from.blockIdx > to.blockIdx || (from.blockIdx === to.blockIdx && from.offset >= to.offset);
  return collapsed ? { state: "collapsed" } : { state: "ok", from, to, text: textBetween(text.blocks, from, to) };
}

/** A block offset as a stored position; `start` sticks to the next character (assoc 0), `end` to the previous. */
export function encodePoint(block: FlatBlock, offset: number, side: "start" | "end"): YRelPos | null {
  const position = fromOffset(block, offset, side);
  if (!position || !(position.type instanceof Y.AbstractType)) return null;
  const relative = Y.createRelativePositionFromTypeIndex(position.type, position.index, side === "start" ? 0 : -1);
  return { fmt: "y13", b64: Buffer.from(Y.encodeRelativePosition(relative)).toString("base64url") };
}
