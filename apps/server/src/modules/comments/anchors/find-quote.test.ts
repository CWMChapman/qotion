import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { blocksToYDoc } from "../../content/index.ts";
import { readDocText, resolveRange } from "./doc-text.ts";
import { findQuoteAnchor } from "./find-quote.ts";
import { paragraphs, xmlText } from "./test-doc.ts";

function found(doc: Y.Doc, quote: string, blockId?: string): string {
  const result = findQuoteAnchor(doc, { quote, blockId });
  if (!result.ok) return result.reason;
  const range = resolveRange(readDocText(doc), result.anchor);
  return range.state === "ok" ? range.text : range.state;
}

describe("findQuoteAnchor", () => {
  it("matches across formatting and counts UTF-16 units", () => {
    const doc = paragraphs(["a", "go 🚀 ship it now"]);
    xmlText(doc, "a").format(6, 3, { bold: true });
    expect(found(doc, "🚀 ship it")).toBe("🚀 ship it");
  });

  it("finds a quote on either side of a mention and across a hard break", () => {
    const doc = blocksToYDoc([
      {
        id: "a",
        type: "paragraph",
        content: [
          { type: "text", text: "ask ", styles: {} },
          { type: "mention", props: { userId: "01950000-0000-7000-8000-000000000001" } },
          { type: "text", text: " today\nnot later", styles: {} },
        ],
      },
    ]);
    expect(found(doc, "ask ")).toBe("ask ");
    expect(found(doc, " today")).toBe(" today");
    expect(found(doc, "today not")).toBe("today not");
    expect(found(doc, "ask ￼ today")).toBe("ask ￼ today");
  });

  it("refuses a missing or repeated quote unless the block settles it", () => {
    const doc = paragraphs(["a", "same words"], ["b", "same words"]);
    expect(found(doc, "absent")).toBe("not_found");
    expect(found(doc, "same")).toBe("ambiguous");
    expect(findQuoteAnchor(doc, { quote: "same", blockId: "b" })).toMatchObject({ ok: true, anchor: { blockId: "b" } });
  });
});
