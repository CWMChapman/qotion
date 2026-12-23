// A stored anchor against the local Y doc and ProseMirror doc. Pure. The Y rules mirror the
// server's `anchors/doc-text.ts`, so both sides agree on what is broken.
import { DOC_FRAGMENT, type ThreadAnchorBlock, type ThreadAnchorRange, type YRelPos } from "@tn/core/contracts";
import { flattenBlocks, toOffset, type FlatBlock, type HealPoint, type YXmlLike } from "@tn/core/domain";
import * as Y from "yjs";
import type { z } from "zod";
import { decodePosition, pmBlocks, textSpan, type PmNodeLike } from "./relpos.ts";

export type RangeAnchor = z.infer<typeof ThreadAnchorRange>;
export type InlineAnchor = RangeAnchor | z.infer<typeof ThreadAnchorBlock>;

export interface DocText {
  doc: Y.Doc;
  blocks: FlatBlock[];
  /** The block that maps each Y type (its content element and text runs). */
  byType: ReadonlyMap<YXmlLike, FlatBlock>;
  byId: ReadonlyMap<string, FlatBlock>;
}

export type OrphanReason = "collapsed" | "gone" | "block-missing" | "invalid";

export type Resolution =
  | {
      state: "ok";
      from: number;
      to: number;
      /** The block holding `from`. */
      blockId: string;
      /** A whole non-text or empty block: `from`..`to` is the node, for a node decoration. */
      node: boolean;
      /** The text now covered, blocks joined by a newline. */
      text: string;
      /** Blocks holding the resolved positions. */
      seeds: string[];
    }
  | { state: "pending" }
  | { state: "orphan"; reason: OrphanReason; seeds: string[] };

/** One flatten per pass; every anchor of the pass reads it. */
export function readDocText(doc: Y.Doc): DocText {
  const blocks = flattenBlocks(doc.getXmlFragment(DOC_FRAGMENT));
  const byType = new Map<YXmlLike, FlatBlock>();
  const byId = new Map<string, FlatBlock>();
  for (const block of blocks) {
    if (!byId.has(block.blockId)) byId.set(block.blockId, block);
    if (block.content) byType.set(block.content, block);
    for (const run of block.runs) byType.set(run.ref, block);
  }
  return { doc, blocks, byType, byId };
}

type PointState = { state: "ok"; point: HealPoint } | { state: "invalid" | "pending" | "gone" };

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

function pointOf({ byType }: DocText, type: Y.AbstractType<unknown>, index: number): HealPoint | null {
  if (!(type instanceof Y.XmlText || type instanceof Y.XmlElement)) return null;
  const block = byType.get(type);
  const offset = block ? toOffset(block, type, index) : null;
  return block && offset !== null ? { blockIdx: block.index, offset } : null;
}

/** `followUndone: false` is the view of the server and of every client that did not do the undo. */
export function resolvePoint(text: DocText, position: YRelPos, followUndone = true): PointState {
  const { doc } = text;
  const decoded = decodePosition(position);
  if (!decoded) return { state: "invalid" };
  const anchorId = decoded.item ?? decoded.type;
  if (anchorId && Y.getState(doc.store, anchorId.client) <= anchorId.clock) return { state: "pending" };
  try {
    const absolute = Y.createAbsolutePositionFromRelativePosition(decoded, doc, followUndone);
    if (!absolute) return { state: "gone" };
    const alive = liveness(absolute.type, doc);
    if (alive !== "live") return { state: alive };
    const point = pointOf(text, absolute.type, absolute.index);
    return point ? { state: "ok", point } : { state: "gone" };
  } catch {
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

type Orphan = Extract<Resolution, { state: "orphan" }>;

const orphan = (reason: OrphanReason, seeds: string[] = []): Orphan => ({ state: "orphan", reason, seeds });

function resolveBlock(blockId: string, text: DocText, pmDoc: PmNodeLike): Resolution {
  const flat = text.byId.get(blockId);
  if (!flat) return orphan("block-missing");
  const pm = pmBlocks(pmDoc).get(blockId);
  if (!pm) return { state: "pending" };
  const node = flat.text === "";
  return {
    state: "ok",
    from: node ? pm.nodeFrom : pm.start,
    to: node ? pm.nodeTo : pm.end,
    blockId,
    node,
    text: flat.text,
    seeds: [blockId],
  };
}

const WORST_FIRST = ["invalid", "pending", "gone"] as const;

const isCollapsed = (from: HealPoint, to: HealPoint): boolean =>
  from.blockIdx > to.blockIdx || (from.blockIdx === to.blockIdx && from.offset >= to.offset);

/** The two resolved points of a range, placed in ProseMirror. */
function placeRange({ text, pmDoc }: Omit<ResolveContext, "ready">, [from, to]: [HealPoint, HealPoint], seeds: string[]): Resolution {
  if (isCollapsed(from, to)) {
    return orphan("collapsed", seeds);
  }
  const table = pmBlocks(pmDoc);
  const startBlock = text.blocks[from.blockIdx];
  const endBlock = text.blocks[to.blockIdx];
  const blockId = startBlock?.blockId ?? "";
  const first = startBlock && textSpan(table, startBlock);
  const last = endBlock && textSpan(table, endBlock);
  // ProseMirror has not caught up with the Y doc yet.
  if (!first || !last || first.start + from.offset > first.end || last.start + to.offset > last.end) {
    return { state: "pending" };
  }
  return {
    state: "ok",
    from: first.start + from.offset,
    to: last.start + to.offset,
    blockId,
    node: false,
    text: textBetween(text.blocks, from, to),
    seeds,
  };
}

type RangePoints =
  | { state: "ok"; points: [HealPoint, HealPoint]; seeds: string[] }
  | Exclude<Resolution, { state: "ok" }>;

function rangePoints(anchor: RangeAnchor, text: DocText, followUndone: boolean): RangePoints {
  const start = resolvePoint(text, anchor.start, followUndone);
  const end = resolvePoint(text, anchor.end, followUndone);
  const seeds = [start, end].flatMap((point) => {
    const id = point.state === "ok" ? text.blocks[point.point.blockIdx]?.blockId : undefined;
    return id === undefined ? [] : [id];
  });
  if (start.state === "ok" && end.state === "ok") return { state: "ok", points: [start.point, end.point], seeds };
  const failed = WORST_FIRST.find((state) => start.state === state || end.state === state) ?? "invalid";
  return failed === "pending" ? { state: "pending" } : orphan(failed, seeds);
}

function resolveRangeAnchor(anchor: RangeAnchor, text: DocText, pmDoc: PmNodeLike): Resolution {
  const found = rangePoints(anchor, text, true);
  return found.state === "ok" ? placeRange({ text, pmDoc }, found.points, found.seeds) : found;
}

export type StoredResolution =
  | { state: "ok"; text: string; seeds: string[] }
  | Exclude<Resolution, { state: "ok" }>;

/**
 * The stored positions as the server resolves them, which is what healing judges: undone deletions
 * are not followed, so the client that did the undo sees the break it has to repair for everyone else.
 */
export function resolveStored(anchor: RangeAnchor, text: DocText): StoredResolution {
  const found = rangePoints(anchor, text, false);
  if (found.state !== "ok") return found;
  const [from, to] = found.points;
  if (isCollapsed(from, to)) return orphan("collapsed", found.seeds);
  return { state: "ok", text: textBetween(text.blocks, from, to), seeds: found.seeds };
}

export interface ResolveContext {
  text: DocText;
  pmDoc: PmNodeLike;
  /** False before the first sync: nothing is judged yet. */
  ready: boolean;
}

export function resolveAnchor(anchor: InlineAnchor, { text, pmDoc, ready }: ResolveContext): Resolution {
  if (!ready) return { state: "pending" };
  return anchor.kind === "block" ? resolveBlock(anchor.blockId, text, pmDoc) : resolveRangeAnchor(anchor, text, pmDoc);
}
