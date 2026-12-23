import { describe, expect, it } from "vitest";
import { CommentId, PageId, type Thread, ThreadId, UserId } from "@tn/core/contracts";
import { extendOrder, panelEntries, threadAuthors } from "./sections.ts";

const ADA = UserId.parse("01950000-0000-7000-8000-000000000001");
const BO = UserId.parse("01950000-0000-7000-8000-000000000002");
const PAGE = PageId.parse("01950000-0000-7000-8000-000000000101");
const at = (hour: number) => `2026-12-09T${String(hour).padStart(2, "0")}:00:00.000Z`;

function thread(n: number, extra: Partial<Thread> = {}, author = ADA): Thread {
  const id = ThreadId.parse(`01950000-0000-7000-8000-000000000a0${n}`);
  const comment = {
    id: CommentId.parse(`01950000-0000-7000-8000-000000000b0${n}`),
    threadId: id,
    author: { kind: "user" as const, id: author, clientId: null },
    body: { v: 1 as const, spans: [{ type: "text" as const, text: "Hi" }] },
    createdAt: at(1),
    editedAt: null,
    deletedAt: null,
    version: 1,
  };
  return {
    id,
    pageId: PAGE,
    blockId: null,
    anchor: { v: 1, kind: "page" },
    createdBy: author,
    createdAt: at(1),
    lastActivityAt: at(n),
    resolvedAt: null,
    resolvedBy: null,
    version: 1,
    comments: [comment],
    ...extra,
  };
}

const onBlock = (n: number, extra: Partial<Thread> = {}) =>
  thread(n, { blockId: "b1" as Thread["blockId"], anchor: { v: 1, kind: "block", blockId: "b1" }, ...extra });
const ids = (entries: { thread: Thread }[]) => entries.map((entry) => entry.thread.id);

describe("panelEntries", () => {
  it("lists page and inline threads together by recent activity, split by status", () => {
    const [a, b, c] = [thread(1), onBlock(2), thread(3, { resolvedAt: at(4), resolvedBy: ADA })];
    expect(ids(panelEntries([a, b, c], { tab: "open" }))).toEqual([b.id, a.id]);
    expect(panelEntries([a, b, c], { tab: "open" }).map((e) => e.kind)).toEqual(["inline", "page"]);
    expect(ids(panelEntries([a, b, c], { tab: "resolved" }))).toEqual([c.id]);
  });

  it("keeps the frozen order when activity changes, and puts later threads at the end", () => {
    const [a, b] = [thread(1), thread(2)];
    const order = extendOrder([], [a, b]);
    const replied = { ...a, lastActivityAt: at(9) };
    expect(ids(panelEntries([replied, b, thread(3)], { tab: "open", order }))).toEqual([b.id, a.id, thread(3).id]);
    expect(extendOrder(order, [replied, b])).toBe(order);
  });

  it("filters by a person with a comment that is not deleted", () => {
    const mine = thread(1);
    const theirs = thread(2, {}, BO);
    const gone = thread(3, { comments: [{ ...thread(3, {}, BO).comments[0]!, body: null, deletedAt: at(2) }] });
    expect(ids(panelEntries([mine, theirs, gone], { tab: "open", personId: BO }))).toEqual([theirs.id]);
    expect(threadAuthors([mine, theirs, gone])).toEqual([ADA, BO]);
  });

  it("flags what an orphaned inline thread lost, never a page thread", () => {
    const range = thread(3, {
      blockId: "b1" as Thread["blockId"],
      anchor: { v: 1, kind: "range", blockId: "b1", quote: "q", start: { fmt: "y13", b64: "AAAA" }, end: { fmt: "y13", b64: "AAAA" } },
    });
    const all = [thread(1), onBlock(2), range];
    const entries = panelEntries(all, { tab: "open", orphaned: new Set(all.map((t) => t.id)) });
    expect(entries.map((e) => e.orphan)).toEqual(["text", "block", null]);
  });
});
