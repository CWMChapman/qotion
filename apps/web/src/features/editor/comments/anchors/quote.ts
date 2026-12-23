// A ProseMirror selection as an anchor to send: the quote is read from the Y side, exactly as the server reads it.
import { truncateQuote, type HealPoint } from "@tn/core/domain";
import type { PmBlock, PmNodeLike } from "./relpos.ts";
import { encodePoint, pmBlocks, textSpan } from "./relpos.ts";
import { textBetween, type DocText, type InlineAnchor } from "./resolve.ts";

export interface Selection {
  from: number;
  to: number;
}

type Span = [HealPoint, HealPoint];

/** A selection beginning at the end of a block, or ending at the start of one, does not include that block. */
function trimEdges(text: DocText, spans: Span[]): Span | null {
  const atBlockEnd = ([point]: Span): boolean => point.offset === text.blocks[point.blockIdx]?.text.length;
  const kept = [...spans];
  while (kept.length > 1 && kept[0] && atBlockEnd(kept[0])) kept.shift();
  while (kept.length > 1 && kept.at(-1)?.[1].offset === 0) kept.pop();
  const first = kept[0]?.[0];
  const last = kept.at(-1)?.[1];
  return first && last ? [first, last] : null;
}

/** The first and last selected character positions among the text blocks the selection touches. */
function selectedSpan(text: DocText, table: ReadonlyMap<string, PmBlock>, { from, to }: Selection): Span | null {
  const spans: Span[] = [];
  for (const block of text.blocks) {
    const pm = textSpan(table, block);
    if (!pm || !block.content || pm.end < from || pm.start > to) continue;
    const at = (pos: number): HealPoint => ({ blockIdx: block.index, offset: Math.max(0, Math.min(pos, pm.end) - pm.start) });
    spans.push([at(from), at(to)]);
  }
  return trimEdges(text, spans);
}

/** The innermost block at a position. */
function blockAt(table: ReadonlyMap<string, PmBlock>, pos: number): string | null {
  let found: string | null = null;
  for (const block of table.values()) {
    if (block.pos <= pos && pos < block.pos + block.size) found = block.blockId;
  }
  return found;
}

function rangeAnchor(text: DocText, [first, last]: Span): InlineAnchor | null {
  const selected = textBetween(text.blocks, first, last);
  const startBlock = text.blocks[first.blockIdx];
  const endBlock = text.blocks[last.blockIdx];
  if (selected === "" || !startBlock || !endBlock) return null;
  const start = encodePoint(startBlock, first.offset, "start");
  const end = encodePoint(endBlock, last.offset, "end");
  if (!start || !end) return null;
  return {
    v: 1,
    kind: "range",
    start,
    end,
    blockId: startBlock.blockId,
    ...(endBlock.blockId === startBlock.blockId ? {} : { endBlockId: endBlock.blockId }),
    ...truncateQuote(selected),
  };
}

/**
 * A range anchor for the selected text; a block anchor when no text is selected (caret, node selection, non-text
 * block); null when the position is in no block. The blocks of a range are re-derived by the server.
 */
export function selectionAnchor(text: DocText, pmDoc: PmNodeLike, selection: Selection): InlineAnchor | null {
  const table = pmBlocks(pmDoc);
  const span = selection.from < selection.to ? selectedSpan(text, table, selection) : null;
  const range = span && rangeAnchor(text, span);
  if (range) return range;
  const blockId = blockAt(table, selection.from);
  return blockId === null ? null : { v: 1, kind: "block", blockId };
}
