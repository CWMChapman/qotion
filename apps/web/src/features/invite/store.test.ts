import { InvitationId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { createInvitesStore, type InvitesApi, type MyInvitation } from "./store.ts";

const INVITE_ID = InvitationId.parse("01950000-0000-7000-8000-000000000001");
const USER_ID = UserId.parse("01950000-0000-7000-8000-000000000002");
const WORKSPACE_ID = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");

const SAMPLE_INVITE: MyInvitation = {
  id: INVITE_ID,
  workspaceName: "Design",
  workspaceIcon: null,
  role: "member",
  inviterName: "Ada",
  expiresAt: "2027-01-01T00:00:00.000Z",
};

function makeApi(declineImpl: InvitesApi["decline"]): InvitesApi {
  return {
    list: async () => [SAMPLE_INVITE],
    accept: async () => ({ workspaceId: WORKSPACE_ID, workspaceSlug: "design", alreadyMember: false }),
    decline: declineImpl,
  };
}

describe("invites store", () => {
  it("keeps the invitation row when decline fails with a non-terminal error", async () => {
    const store = createInvitesStore({
      api: makeApi(async () => {
        throw new ApiError("NETWORK", "offline", { status: 0 });
      }),
    });
    store.actions.setContext({ account: 0, userId: USER_ID });
    await store.actions.load();

    await expect(store.actions.decline(INVITE_ID)).rejects.toThrow("offline");
    expect(store.getState().items).toEqual([SAMPLE_INVITE]);
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().error).toBe("offline");
  });

  it("removes the invitation row when decline fails with a terminal error", async () => {
    const store = createInvitesStore({
      api: makeApi(async () => {
        throw new ApiError("INVITE_EXPIRED", "expired", { status: 410 });
      }),
    });
    store.actions.setContext({ account: 0, userId: USER_ID });
    await store.actions.load();

    await expect(store.actions.decline(INVITE_ID)).rejects.toThrow("expired");
    expect(store.getState().items).toEqual([]);
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().error).toBe("This invitation is no longer valid.");
  });

  it("clears the previous account's invitations when the account changes, even if the next load fails", async () => {
    let fail = false;
    const store = createInvitesStore({
      api: {
        ...makeApi(async () => undefined),
        list: async () => {
          if (fail) throw new ApiError("NETWORK", "offline", { status: 0 });
          return [SAMPLE_INVITE];
        },
      },
    });
    store.actions.setContext({ account: 0, userId: USER_ID });
    await store.actions.load();
    expect(store.getState().items).toEqual([SAMPLE_INVITE]);

    store.actions.setContext({ account: 0, userId: USER_ID });
    expect(store.getState().items).toEqual([SAMPLE_INVITE]);

    fail = true;
    store.actions.setContext({ account: 1, userId: UserId.parse("01950000-0000-7000-8000-000000000003") });
    expect(store.getState().items).toEqual([]);
    await store.actions.load();
    expect(store.getState().items).toEqual([]);

    store.actions.setContext(null);
    expect(store.getState().items).toEqual([]);
  });
});
