import { ThreadAnchorInput, type ThreadAnchor, type YRelPos } from "@tn/core/contracts";
import { truncateQuote } from "@tn/core/domain";
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { verifyBlockAnchor, verifyHeal, verifyRangeCreate } from "./verify.ts";
import { around, fork, paragraphs, point, xmlText } from "./test-doc.ts";

const LONG = "the quarterly launch plan";

type Range = { start: YRelPos; end: YRelPos };

const stored = (range: Range, quote: string, blockId = "a"): ThreadAnchor => ({
  v: 1,
  kind: "range",
  ...range,
  blockId,
  quote,
});

const heal = (doc: Y.Doc, anchor: ThreadAnchor, target: Range) =>
  verifyHeal(doc, { stored: anchor, resolved: false, ...target });

const reason = (verdict: ReturnType<typeof verifyHeal>) => (verdict.ok ? "ok" : "reason" in verdict ? verdict.reason : verdict.code);

/** A thread on `quote` in block "a" whose text was then deleted. */
function broken(quote: string, rest: [string, string][]) {
  const doc = paragraphs(["a", quote], ...rest);
  const anchor = stored(around(doc, "a", quote), quote);
  xmlText(doc, "a").delete(0, quote.length);
  return { doc, anchor };
}

describe("verifyRangeCreate", () => {
  it("derives the blocks from the positions", () => {
    const doc = paragraphs(["a", "alpha"], ["b", "beta"]);
    const range = { start: point(doc, ["a", 2], "start"), end: point(doc, ["b", 2], "end") };
    expect(verifyRangeCreate(doc, { ...range, quote: "pha\nbe" })).toMatchObject({
      ok: true,
      anchor: { blockId: "a", endBlockId: "b", quote: "pha\nbe" },
    });
    expect(verifyRangeCreate(doc, { ...range, quote: "pha\nbe", expectedBlockId: "b" })).toMatchObject({ code: "INVALID_INPUT" });
  });

  it("rejects an invented quote", () => {
    const doc = paragraphs(["a", "hello world"]);
    expect(verifyRangeCreate(doc, { ...around(doc, "a", "hello"), quote: "goodbye" })).toMatchObject({
      code: "ANCHOR_QUOTE_MISMATCH",
    });
  });

  it("checks both ends of a truncated quote", () => {
    const long = "a".repeat(300) + "b".repeat(300);
    const doc = paragraphs(["a", long]);
    const quote = `${long.slice(0, 240)}…${long.slice(-240)}`;
    const input = { ...around(doc, "a", long), quoteTruncated: true };
    expect(verifyRangeCreate(doc, { ...input, quote })).toMatchObject({ ok: true, anchor: { quoteTruncated: true } });
    expect(verifyRangeCreate(doc, { ...input, quote: `${"b".repeat(240)}…${long.slice(-240)}` })).toMatchObject({
      code: "ANCHOR_QUOTE_MISMATCH",
    });
  });

  it("accepts a truncated quote with an emoji at the cut, and the contract refuses half of one", () => {
    const long = `${"a".repeat(239)}😀${"b".repeat(400)}`;
    const doc = paragraphs(["a", long]);
    const range = around(doc, "a", long);
    expect(verifyRangeCreate(doc, { ...range, ...truncateQuote(long) })).toMatchObject({ ok: true });
    const anchor = { v: 1, kind: "range", ...range } as const;
    expect(ThreadAnchorInput.safeParse({ ...anchor, quote: long.slice(0, 240) }).success).toBe(false);
    expect(ThreadAnchorInput.safeParse({ ...anchor, quote: long.slice(0, 241) }).success).toBe(true);
  });

  it("rejects bad bytes and a position outside the page body", () => {
    const doc = paragraphs(["a", "hello"]);
    const good = around(doc, "a", "hello");
    const other = Y.createRelativePositionFromTypeIndex(doc.getXmlFragment("other"), 0);
    const foreign = { fmt: "y13" as const, b64: Buffer.from(Y.encodeRelativePosition(other)).toString("base64url") };
    for (const end of [foreign, { fmt: "y13" as const, b64: "____" }]) {
      expect(verifyRangeCreate(doc, { start: good.start, end, quote: "hello" })).toMatchObject({ code: "INVALID_INPUT" });
    }
  });

  it("tells an unsynced item from deleted text", () => {
    const server = paragraphs(["a", "hello"]);
    const client = fork(server);
    xmlText(client, "a").insert(5, " there");
    expect(verifyRangeCreate(server, { ...around(client, "a", "there"), quote: "there" })).toMatchObject({
      code: "ANCHOR_NOT_SYNCED",
    });
    const range = around(server, "a", "ell");
    xmlText(server, "a").delete(1, 3);
    expect(verifyRangeCreate(server, { ...range, quote: "ell" })).toMatchObject({ code: "ANCHOR_TEXT_GONE" });
  });

  it("knows which blocks exist", () => {
    const doc = paragraphs(["a", "x"]);
    expect([verifyBlockAnchor(doc, "a"), verifyBlockAnchor(doc, "z")]).toEqual([true, false]);
  });
});

describe("verifyHeal", () => {
  it("moves a broken anchor to the one neighbouring match", () => {
    const { doc, anchor } = broken("ship it", [["b", "please ship it"]]);
    expect(heal(doc, anchor, around(doc, "b", "ship it"))).toMatchObject({ ok: true, anchor: { blockId: "b", quote: "ship it" } });
  });

  it("heals a strict-partial anchor", () => {
    const doc = paragraphs(["a", LONG], ["b", "next"]);
    const anchor = stored(around(doc, "a", LONG), LONG);
    xmlText(doc, "a").delete(13, LONG.length - 13);
    xmlText(doc, "b").insert(0, `${LONG} `);
    expect(heal(doc, anchor, around(doc, "b", LONG))).toMatchObject({ ok: true });
  });

  // Block breaks are ignored in the neighbourhood, so a split range heals across both blocks.
  it("heals a split range, only onto the split text, and not a second time", () => {
    const quote = "bravo charlie delta";
    const doc = paragraphs(["a", `say ${quote} now`], ["b", "now"], ["c", "x"], ["d", "y"], ["e", quote]);
    const anchor = stored(around(doc, "a", quote), quote);
    const tail = "say bravo charlie ".length;
    xmlText(doc, "a").delete(tail, "delta now".length);
    xmlText(doc, "b").insert(0, "delta ");
    const target = { start: point(doc, ["a", 4], "start"), end: point(doc, ["b", 5], "end") };

    expect(reason(heal(doc, anchor, around(doc, "e", quote)))).toBe("wrong_target");
    const verdict = heal(doc, anchor, target);
    expect(verdict).toMatchObject({ ok: true, anchor: { blockId: "a", endBlockId: "b", quote } });
    if (!verdict.ok) throw new Error("not healed");
    // Intended: the healed range reads "bravo charlie \ndelta", neither the quote nor a part of it, so it is
    // never taken for a partial range again and stays where it is.
    expect(reason(heal(doc, verdict.anchor, target))).toBe("not_broken");
  });

  it("refuses to move a healthy thread", () => {
    const doc = paragraphs(["a", LONG], ["b", LONG]);
    expect(reason(heal(doc, stored(around(doc, "a", LONG), LONG), around(doc, "b", LONG)))).toBe("healthy");
  });

  it("refuses duplicates, a wrong target and a short quote far away", () => {
    const filler: [string, string][] = [
      ["b", "x"],
      ["c", "y"],
    ];
    const twice = broken(LONG, [...filler, ["d", LONG], ["e", LONG]]);
    expect(reason(heal(twice.doc, twice.anchor, around(twice.doc, "d", LONG)))).toBe("ambiguous");

    const once = broken(LONG, [...filler, ["d", LONG], ["e", "something else entirely"]]);
    expect(reason(heal(once.doc, once.anchor, around(once.doc, "e", "something else")))).toBe("wrong_target");

    const short = broken("TODO", [...filler, ["d", "TODO"]]);
    expect(reason(heal(short.doc, short.anchor, around(short.doc, "d", "TODO")))).toBe("outside");
  });

  it("refuses resolved, non-range and truncated threads", () => {
    const { doc, anchor } = broken("ship it", [["b", "ship it"]]);
    const target = around(doc, "b", "ship it");
    expect(verifyHeal(doc, { stored: anchor, resolved: true, ...target })).toMatchObject({ code: "THREAD_RESOLVED" });
    expect(heal(doc, { v: 1, kind: "block", blockId: "a" }, target)).toMatchObject({ code: "INVALID_INPUT" });
    expect(heal(doc, { ...anchor, quoteTruncated: true } as ThreadAnchor, target)).toMatchObject({ code: "INVALID_INPUT" });
  });
});
