// `create_comment { quote_text }`: the one exact occurrence inside one block's text,
// turned into a range anchor. The result still goes through the verified create path.
import type { ThreadAnchor } from "@tn/core/contracts";
import type * as Y from "yjs";
import { encodePoint, readDocText } from "./doc-text.ts";

export type FindQuoteResult =
  | { ok: true; anchor: Extract<ThreadAnchor, { kind: "range" }> }
  | { ok: false; reason: "not_found" | "ambiguous" };

export type FindQuoteInput = {
  quote: string;
  /** Limits the search to this block. */
  blockId?: string | undefined;
};

export function findQuoteAnchor(doc: Y.Doc, { quote, blockId }: FindQuoteInput): FindQuoteResult {
  const { blocks } = readDocText(doc);
  const matches = blocks
    .filter((block) => quote !== "" && (blockId === undefined || block.blockId === blockId))
    .flatMap((block) => {
      const found = [];
      for (let at = block.text.indexOf(quote); at !== -1; at = block.text.indexOf(quote, at + 1)) {
        found.push({ block, at });
      }
      return found;
    });
  const [match, second] = matches;
  if (second) return { ok: false, reason: "ambiguous" };
  if (!match) return { ok: false, reason: "not_found" };
  const start = encodePoint(match.block, match.at, "start");
  const end = encodePoint(match.block, match.at + quote.length, "end");
  if (!start || !end) return { ok: false, reason: "not_found" };
  return { ok: true, anchor: { v: 1, kind: "range", start, end, blockId: match.block.blockId, quote } };
}
