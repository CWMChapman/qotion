// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { CommentId, PageId, UserId } from "@tn/core/contracts";
import { toastStore } from "../../common/ui/index.ts";
import { commentsApi } from "./api.ts";
import { pendingDeletes, removeWithUndo } from "./pendingDelete.ts";

const ID = CommentId.parse("01950000-0000-7000-8000-000000000201");
const CTX = {
  account: 0,
  userId: UserId.parse("01950000-0000-7000-8000-000000000001"),
  pageId: PageId.parse("01950000-0000-7000-8000-000000000101"),
};

describe("pending comment delete", () => {
  it("is sent at once on pagehide, and says so when it fails", async () => {
    const remove = vi.spyOn(commentsApi, "removeKeepalive").mockRejectedValue(new Error("nope"));
    removeWithUndo(CTX, ID);
    window.dispatchEvent(new Event("pagehide"));
    expect(remove).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(toastStore.getState().map((t) => t.message)).toContain("Couldn't delete comment"));
    expect(pendingDeletes.get().has(ID)).toBe(false);
    toastStore.clear();
  });
});
