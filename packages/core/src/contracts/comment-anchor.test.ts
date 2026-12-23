import { describe, expect, it } from "vitest";
import futureUnknown from "./__fixtures__/comment-anchor/future-unknown.json" with { type: "json" };
import blockV1 from "./__fixtures__/comment-anchor/v1-block.json" with { type: "json" };
import pageV1 from "./__fixtures__/comment-anchor/v1-page.json" with { type: "json" };
import rangeV1 from "./__fixtures__/comment-anchor/v1-range.json" with { type: "json" };
import {
  CreateThreadRequest,
  ErrorCode,
  HealAnchorsRequest,
  ThreadAnchor,
  ThreadAnchorInput,
  ThreadAnchorUnknown,
  ThreadsResponse,
  parseActivityDiff,
  parseThreadAnchor,
} from "./index.ts";

const PAGE = "01950000-0000-7000-8000-000000000030";
const THREAD = "01950000-0000-7000-8000-000000000a01";
const AT = "2026-12-09T11:00:00.000Z";
const range = rangeV1[0]!;
const body = { v: 1, spans: [{ type: "text", text: "hi" }] };
const thread = (anchor?: unknown) => ({
  id: THREAD,
  pageId: PAGE,
  blockId: null,
  ...(anchor === undefined ? {} : { anchor, lastActivityAt: AT }),
  createdBy: "01950000-0000-7000-8000-000000000001",
  createdAt: AT,
  resolvedAt: null,
  resolvedBy: null,
  version: 0,
  comments: [],
});

describe("comment anchor contract", () => {
  it.each([...pageV1, ...blockV1, ...rangeV1])("fixture $kind parses unchanged", (doc) => {
    expect(parseThreadAnchor(doc)).toEqual(doc);
  });

  it.each(["abc", "ab+/cdef", "abcd=", "a".repeat(257)])("rejects bad b64 %s", (b64) => {
    expect(ThreadAnchor.safeParse({ ...range, start: { fmt: "y13", b64 } }).success).toBe(false);
  });

  it("limits the quote to 1..500 characters", () => {
    expect(ThreadAnchor.safeParse({ ...range, quote: "" }).success).toBe(false);
    expect(ThreadAnchor.safeParse({ ...range, quote: "a".repeat(500) }).success).toBe(true);
    expect(ThreadAnchor.safeParse({ ...range, quote: "a".repeat(501) }).success).toBe(false);
  });

  it("lets only an input range omit its blocks", () => {
    const bare = { ...range, blockId: undefined };
    expect(ThreadAnchorInput.safeParse(bare).success).toBe(true);
    expect(ThreadAnchor.safeParse(bare).success).toBe(false);
  });

  it.each(futureUnknown)("strict input rejects v $v $kind", (anchor) => {
    expect(ThreadAnchor.safeParse(anchor).success).toBe(false);
    expect(CreateThreadRequest.safeParse({ pageId: PAGE, anchor, body }).success).toBe(false);
  });

  it("a thread list with newer anchors still parses, keeping them as unknown", () => {
    const parsed = ThreadsResponse.parse({ threads: futureUnknown.map((a) => thread(a)) });
    expect(parsed.threads.map((t) => t.anchor)).toEqual(futureUnknown);
    for (const t of parsed.threads) expect(ThreadAnchorUnknown.safeParse(t.anchor).success).toBe(true);
  });

  it("reads a thread from an older server, which sends no anchor", () => {
    const [t] = ThreadsResponse.parse({ threads: [thread()] }).threads;
    expect(t!.anchor).toEqual({ v: 1, kind: "unknown" });
  });
});

describe("heal request", () => {
  const item = { threadId: THREAD, version: 0, start: range.start, end: range.end };
  const parses = (heals: unknown[]) => HealAnchorsRequest.safeParse({ pageId: PAGE, heals }).success;

  it("takes 1 to 100 items with unique threads", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...item, threadId: `01950000-0000-7000-8000-${String(i).padStart(12, "0")}` }));
    expect(parses([item])).toBe(true);
    expect(parses(many(100))).toBe(true);
    expect(parses([])).toBe(false);
    expect(parses(many(101))).toBe(false);
    expect(parses([item, item])).toBe(false);
  });

  it("knows the anchor error codes", () => {
    for (const code of ["ANCHOR_QUOTE_MISMATCH", "ANCHOR_NOT_SYNCED", "ANCHOR_TEXT_GONE", "ANCHOR_HEAL_REFUSED", "THREAD_RESOLVED", "LIMIT_EXCEEDED"])
      expect(ErrorCode.options).toContain(code);
  });
});

describe("imported comment diff", () => {
  it("accepts only v1 imported: true", () => {
    expect(() => parseActivityDiff("comment.created", { v: 1, imported: false })).toThrow();
    expect(() => parseActivityDiff("comment.created", { v: 2, imported: true })).toThrow();
  });
});
