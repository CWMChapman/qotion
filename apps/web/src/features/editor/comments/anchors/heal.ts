// Healing broken range anchors. Pure: no timers, no requests.
// The server re-checks every item with the same core rule.
import { HEAL_ANCHORS_MAX, type HealAnchorItem } from "@tn/core/contracts";
import { findHealTarget, healNeighbourhood } from "@tn/core/domain";
import { encodePoint } from "./relpos.ts";
import { resolveStored, type DocText, type InlineAnchor, type RangeAnchor, type StoredResolution } from "./resolve.ts";

function isBroken(anchor: RangeAnchor, resolution: StoredResolution): boolean {
  if (resolution.state === "orphan") return resolution.reason === "collapsed" || resolution.reason === "gone";
  // A split or merge moved part of the range into new Yjs items.
  return resolution.state === "ok" && resolution.text !== anchor.quote && anchor.quote.includes(resolution.text);
}

/** The stored resolution of an anchor that should be looked for elsewhere, else null. */
function brokenResolution(anchor: InlineAnchor, text: DocText): StoredResolution | null {
  if (anchor.kind !== "range" || anchor.quoteTruncated === true) return null;
  const resolution = resolveStored(anchor, text);
  return isBroken(anchor, resolution) ? resolution : null;
}

/** Whether this anchor, as stored, should be looked for elsewhere. */
export function needsHeal(anchor: InlineAnchor, text: DocText): anchor is RangeAnchor {
  return brokenResolution(anchor, text) !== null;
}

/** New positions for a broken anchor, or null when the rule finds no single place. */
export function findHeal(anchor: InlineAnchor, text: DocText): Pick<HealAnchorItem, "start" | "end"> | null {
  const resolution = brokenResolution(anchor, text);
  if (anchor.kind !== "range" || !resolution || resolution.state === "pending") return null;
  const blocks = text.blocks.map((block) => ({ id: block.blockId, text: block.text }));
  const seeds = [anchor.blockId, ...(anchor.endBlockId ? [anchor.endBlockId] : []), ...resolution.seeds];
  const target = findHealTarget({ blocks, neighbourhood: healNeighbourhood(blocks, seeds), quote: anchor.quote });
  if ("refused" in target) return null;
  const first = text.blocks[target.from.blockIdx];
  const last = text.blocks[target.to.blockIdx];
  const start = first && encodePoint(first, target.from.offset, "start");
  const end = last && encodePoint(last, target.to.offset, "end");
  return start && end ? { start, end } : null;
}

/** The lowest user id among the online collaborators who may comment heals first. */
export function isHealLeader(selfId: string, onlineCommenterIds: readonly string[]): boolean {
  return onlineCommenterIds.every((id) => selfId <= id);
}

/** How long a candidate waits (idle time) before this client sends it; `random` is in [0, 1). */
export function healDelayMs(leader: boolean, random: number): number {
  return leader ? 2_000 + Math.floor(random * 2_000) : 20_000 + Math.floor(random * 5_000);
}

/** Items the server refused. One is not sent again while the thread's version and new positions are unchanged. */
export interface HealRefusals {
  refuse(item: HealAnchorItem): void;
  has(item: HealAnchorItem): boolean;
}

const fingerprint = ({ version, start, end }: HealAnchorItem): string => `${version}|${start.b64}|${end.b64}`;

export function createHealRefusals(): HealRefusals {
  const refused = new Map<string, string>();
  return {
    refuse: (item) => void refused.set(item.threadId, fingerprint(item)),
    has: (item) => refused.get(item.threadId) === fingerprint(item),
  };
}

/** One call's worth of items: refused ones left out, the rest wait for the next pass. */
export function healBatch(candidates: readonly HealAnchorItem[], refusals: HealRefusals): HealAnchorItem[] {
  return candidates.filter((item) => !refusals.has(item)).slice(0, HEAL_ANCHORS_MAX);
}
