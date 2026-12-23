import { describe, expect, it } from "vitest";
import { blocksToYDoc } from "../../content/index.ts";
import { blockQuotes } from "./block-quote.ts";
import { findQuoteAnchor } from "./find-quote.ts";
import { paragraphs } from "./test-doc.ts";
import { verifyRangeCreate } from "./verify.ts";

describe("blockQuotes", () => {
  it("gives null for a block that is gone, empty or holds no text", () => {
    const doc = blocksToYDoc([
      { id: "empty", type: "paragraph", content: "" },
      { id: "rule", type: "divider" },
    ]);
    const quoteOf = blockQuotes(doc);

    expect(quoteOf("unknown")).toBeNull();
    expect(quoteOf("empty")).toBeNull();
    expect(quoteOf("rule")).toBeNull();
  });

  it("gives null for a table, whose cell text only range anchors use", () => {
    const doc = blocksToYDoc([{ id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: ["one", "two words"] }] } }]);

    expect(blockQuotes(doc)("t")).toBeNull();
    const found = findQuoteAnchor(doc, { quote: "words", blockId: "t" });
    if (!found.ok) throw new Error("not found");
    expect(verifyRangeCreate(doc, found.anchor)).toMatchObject({ ok: true, anchor: { blockId: "t", quote: "words" } });
  });

  it("shows a mention atom as '@…'", () => {
    const doc = blocksToYDoc([
      {
        id: "b1",
        type: "paragraph",
        content: [
          { type: "text", text: "Ask ", styles: {} },
          { type: "mention", props: { userId: "01950000-0000-7000-8000-000000000001" } },
          { type: "text", text: " today", styles: {} },
        ],
      },
    ]);

    expect(blockQuotes(doc)("b1")).toBe("Ask @… today");
  });

  it("caps at 200 chars without splitting a surrogate pair", () => {
    const doc = paragraphs(["long", "a".repeat(300)], ["emoji", `${"a".repeat(199)}😀${"b".repeat(99)}`]);
    const quoteOf = blockQuotes(doc);

    expect(quoteOf("long")).toBe("a".repeat(200));
    // The cut at 200 would keep only the emoji's high surrogate.
    expect(quoteOf("emoji")).toBe("a".repeat(199));
  });
});
