import { describe, expect, it } from "vitest";
import { CommentId, PageId, ThreadId } from "@tn/core/contracts";
import { commentLinkUrl } from "./commentLink.ts";

const PAGE = PageId.parse("01950000-0000-7000-8000-000000000101");
const THREAD = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
const COMMENT = CommentId.parse("01950000-0000-7000-8000-000000000a02");

describe("commentLinkUrl", () => {
  it("points at the full page with thread and comment, and no hash", () => {
    const url = commentLinkUrl("https://notes.test", {
      workspace: { n: "1", slug: "ada" },
      pageId: PAGE,
      threadId: THREAD,
      commentId: COMMENT,
    });
    expect(url).toBe(`https://notes.test/u/1/w/ada/p/${PAGE}?thread=${THREAD}&comment=${COMMENT}`);
  });
});
