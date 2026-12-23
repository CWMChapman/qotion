// The quote of a block thread, read from the page body each time it is shown and never stored.
import { quoteForDisplay } from "@tn/core/domain";
import type * as Y from "yjs";
import { readDocText } from "./doc-text.ts";

const BLOCK_QUOTE_MAX = 200;
const LONE_HIGH_SURROGATE = /[\uD800-\uDBFF]$/;

/** Display form of the block's text, at most 200 chars; null when the block is gone or holds no text. */
export function blockQuotes(doc: Y.Doc): (blockId: string) => string | null {
  // A table's cells share its id; the block itself holds no text.
  const blocks = readDocText(doc).blocks.filter((block) => block.cell === undefined);
  const texts = new Map(blocks.map((block) => [block.blockId, block.text]));
  return (blockId) => {
    const text = quoteForDisplay(texts.get(blockId) ?? "").slice(0, BLOCK_QUOTE_MAX);
    return text.replace(LONE_HIGH_SURROGATE, "") || null;
  };
}
