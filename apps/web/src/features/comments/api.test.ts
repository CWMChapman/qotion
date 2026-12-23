import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER, CommentId, MUTATION_HEADER, PageId, USER_HEADER, UserId } from "@tn/core/contracts";
import { commentsApi } from "./api.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("commentsApi.removeKeepalive", () => {
  it("sends a keepalive DELETE with the account, user and mutation headers", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", fetch);
    const userId = UserId.parse("01950000-0000-7000-8000-000000000001");
    const ctx = { account: 2, userId, pageId: PageId.parse("01950000-0000-7000-8000-000000000101") };
    const id = CommentId.parse("01950000-0000-7000-8000-000000000201");
    await commentsApi.removeKeepalive(ctx, id, "mutation-1");
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.keepalive).toBe(true);
    expect(init?.method).toBe("DELETE");
    expect(init?.headers).toMatchObject({ [ACCOUNT_HEADER]: "2", [USER_HEADER]: userId, [MUTATION_HEADER]: "mutation-1" });
  });
});
