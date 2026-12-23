// The server never trusts a client anchor. Pure over a Y.Doc: run it before any
// transaction or lock. The caller has already checked permission and the thread-to-page binding.
import type { ThreadAnchor, YRelPos } from "@tn/core/contracts";
import { findHealTarget, healNeighbourhood, truncateQuote, type HealPoint } from "@tn/core/domain";
import type * as Y from "yjs";
import { readDocText, resolvePoint, resolveRange, type DocText } from "./doc-text.ts";

type RangeAnchor = Extract<ThreadAnchor, { kind: "range" }>;

export type AnchorRefusal =
  | { ok: false; code: "INVALID_INPUT" | "ANCHOR_NOT_SYNCED" | "ANCHOR_TEXT_GONE" | "ANCHOR_QUOTE_MISMATCH" | "THREAD_RESOLVED" }
  | { ok: false; code: "ANCHOR_HEAL_REFUSED"; reason: HealRefusalReason };

export type HealRefusalReason = "healthy" | "not_broken" | "no_match" | "ambiguous" | "outside" | "wrong_target";

export type AnchorVerdict = { ok: true; anchor: RangeAnchor } | AnchorRefusal;

export type RangeCreateInput = {
  start: YRelPos;
  end: YRelPos;
  quote: string;
  quoteTruncated?: boolean | undefined;
  /** The legacy top-level `blockId` of the request, when it was sent next to the anchor. */
  expectedBlockId?: string | undefined;
};

export type HealInput = {
  /** The thread's stored anchor and state. */
  stored: ThreadAnchor;
  resolved: boolean;
  start: YRelPos;
  end: YRelPos;
};

function quoteMatches(text: string, quote: string, truncated: boolean): boolean {
  if (!truncated) return text === quote;
  const expected = truncateQuote(text);
  return expected.quoteTruncated === true && expected.quote === quote;
}

/** The anchor to store: positions and quote as given, blocks always derived from the positions. */
function derived(
  text: DocText,
  range: { start: YRelPos; end: YRelPos; quote: string; quoteTruncated?: boolean | undefined },
  points: { from: HealPoint; to: HealPoint },
): RangeAnchor | null {
  const blockId = text.blocks[points.from.blockIdx]?.blockId;
  const endBlockId = text.blocks[points.to.blockIdx]?.blockId;
  if (blockId === undefined || endBlockId === undefined) return null;
  return {
    v: 1,
    kind: "range",
    start: range.start,
    end: range.end,
    blockId,
    ...(endBlockId === blockId ? {} : { endBlockId }),
    quote: range.quote,
    ...(range.quoteTruncated ? { quoteTruncated: true } : {}),
  };
}

export function verifyRangeCreate(doc: Y.Doc, input: RangeCreateInput): AnchorVerdict {
  const text = readDocText(doc);
  const range = resolveRange(text, input);
  if (range.state === "invalid") return { ok: false, code: "INVALID_INPUT" };
  if (range.state === "pending") return { ok: false, code: "ANCHOR_NOT_SYNCED" };
  if (range.state !== "ok") return { ok: false, code: "ANCHOR_TEXT_GONE" };
  if (!quoteMatches(range.text, input.quote, input.quoteTruncated === true)) {
    return { ok: false, code: "ANCHOR_QUOTE_MISMATCH" };
  }
  const anchor = derived(text, input, range);
  if (!anchor || (input.expectedBlockId !== undefined && input.expectedBlockId !== anchor.blockId)) {
    return { ok: false, code: "INVALID_INPUT" };
  }
  return { ok: true, anchor };
}

/** Block anchors only need their block to exist. */
export function verifyBlockAnchor(doc: Y.Doc, blockId: string): boolean {
  return readDocText(doc).blocks.some((block) => block.blockId === blockId);
}

const refused = (reason: HealRefusalReason): AnchorRefusal => ({ ok: false, code: "ANCHOR_HEAL_REFUSED", reason });

/** null when the stored anchor is broken enough to be healed. */
function notBroken(text: DocText, stored: RangeAnchor): AnchorRefusal | null {
  const current = resolveRange(text, stored);
  if (current.state === "collapsed" || current.state === "gone") return null;
  if (current.state !== "ok") return refused("not_broken");
  if (current.text === stored.quote) return refused("healthy");
  return stored.quote.includes(current.text) ? null : refused("not_broken");
}

/** The one place the anchor-location rule allows this quote to move to. */
function healTarget(text: DocText, stored: RangeAnchor) {
  const blocks = text.blocks.map((block) => ({ id: block.blockId, text: block.text }));
  const positions = [stored.start, stored.end].flatMap((position) => {
    const state = resolvePoint(text, position);
    const id = state.state === "ok" ? blocks[state.point.blockIdx]?.id : undefined;
    return id === undefined ? [] : [id];
  });
  const seeds = [stored.blockId, ...(stored.endBlockId ? [stored.endBlockId] : []), ...positions];
  const target = findHealTarget({ blocks, neighbourhood: healNeighbourhood(blocks, seeds), quote: stored.quote });
  if (!("refused" in target)) return target;
  if (target.refused === "ambiguous") return refused("ambiguous");
  const elsewhere = target.refused === "short" && blocks.map((block) => block.text).join("\n").includes(stored.quote);
  return refused(elsewhere ? "outside" : "no_match");
}

const samePoint = (a: HealPoint, b: HealPoint): boolean => a.blockIdx === b.blockIdx && a.offset === b.offset;

export function verifyHeal(doc: Y.Doc, input: HealInput): AnchorVerdict {
  const { stored } = input;
  if (input.resolved) return { ok: false, code: "THREAD_RESOLVED" };
  if (stored.kind !== "range" || stored.quoteTruncated === true) return { ok: false, code: "INVALID_INPUT" };
  const text = readDocText(doc);
  const submitted = resolveRange(text, input);
  if (submitted.state === "invalid") return { ok: false, code: "INVALID_INPUT" };
  if (submitted.state === "pending") return { ok: false, code: "ANCHOR_NOT_SYNCED" };
  const intact = notBroken(text, stored);
  if (intact) return intact;
  const target = healTarget(text, stored);
  if ("ok" in target) return target;
  if (submitted.state !== "ok" || !samePoint(submitted.from, target.from) || !samePoint(submitted.to, target.to)) {
    return refused("wrong_target");
  }
  const anchor = derived(text, { start: input.start, end: input.end, quote: stored.quote }, submitted);
  return anchor ? { ok: true, anchor } : { ok: false, code: "INVALID_INPUT" };
}
