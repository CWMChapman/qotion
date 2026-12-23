import {
  InvitationId,
  Member,
  TeamListItem,
  UserId,
  WorkspaceId,
} from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../common/api/index.ts";
import type { MembersApi } from "./api.ts";
import { createMembersStore, type MembersContext } from "./store.ts";

const USER_1 = UserId.parse("01950000-0000-7000-8000-000000000001");
const USER_2 = UserId.parse("01950000-0000-7000-8000-000000000002");
const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const INV_ID = InvitationId.parse("01950000-0000-7000-8000-000000000050");

const CTX: MembersContext = { account: 0, userId: USER_1, workspaceId: WS_ID };

const MEMBER_1: Member = {
  userId: USER_1,
  name: "Ada Lovelace",
  email: "ada@example.com",
  image: null,
  role: "owner",
  joinedAt: "2026-12-09T11:00:00.000Z",
};

const MEMBER_2: Member = {
  userId: USER_2,
  name: "Grace Hopper",
  email: "grace@example.com",
  image: null,
  role: "member",
  joinedAt: "2026-12-09T11:05:00.000Z",
};

function makeApi(overrides: Partial<MembersApi> = {}): MembersApi {
  const teams: TeamListItem[] = [];
  return {
    listMembers: vi.fn(async () => [MEMBER_1, MEMBER_2]),
    updateMemberRole: vi.fn(async ({ targetUserId, role }) => ({
      ...(targetUserId === USER_1 ? MEMBER_1 : MEMBER_2),
      role,
    })),
    removeMember: vi.fn(async () => undefined),
    listInvitations: vi.fn(async () => []),
    createInvitation: vi.fn(async () => ({
      invitation: {
        id: INV_ID,
        workspaceId: WS_ID,
        email: null,
        role: "member" as const,
        mode: "any" as const,
        teamIds: [],
        invitedBy: USER_1,
        createdAt: "2026-12-09T11:00:00.000Z",
        expiresAt: "2026-12-16T11:00:00.000Z",
        status: "pending" as const,
      },
      link: "http://localhost:4349/invite/tok",
      emailSent: false,
    })),
    revokeInvitation: vi.fn(async () => undefined),
    getInviteLink: vi.fn(async () => "http://localhost:4349/invite/tok"),
    listTeams: vi.fn(async () => teams),
    ...overrides,
  };
}

describe("membersStore", () => {
  it("applies role change optimistically and keeps updated role on success", async () => {
    let resolvePatch: (m: Member) => void = () => undefined;
    const api = makeApi({
      updateMemberRole: vi.fn(
        () =>
          new Promise<Member>((resolve) => {
            resolvePatch = resolve;
          }),
      ),
    });
    const store = createMembersStore({ api });
    await store.actions.load(CTX);

    const pending = store.actions.changeRole(USER_2, "admin", CTX);
    expect(store.getState().members.find((m) => m.userId === USER_2)?.role).toBe("admin");
    expect(store.getState().pendingUsers).toContain(USER_2);

    resolvePatch({ ...MEMBER_2, role: "admin" });
    await pending;

    expect(store.getState().members.find((m) => m.userId === USER_2)?.role).toBe("admin");
    expect(store.getState().pendingUsers).toEqual([]);
    expect(store.getState().toast).toBeNull();
  });

  it("rolls back role change and shows toast on LAST_OWNER", async () => {
    const api = makeApi({
      updateMemberRole: vi.fn(async () => {
        throw new ApiError("LAST_OWNER", "Last owner cannot be demoted", { status: 409 });
      }),
    });
    const store = createMembersStore({ api });
    await store.actions.load(CTX);

    await store.actions.changeRole(USER_1, "admin", CTX);

    expect(store.getState().members.find((m) => m.userId === USER_1)?.role).toBe("owner");
    expect(store.getState().pendingUsers).toEqual([]);
    expect(store.getState().toast).toMatch(/last workspace owner/i);
  });

  it("applies remove optimistically and rolls back with toast on 403", async () => {
    const api = makeApi({
      removeMember: vi.fn(async () => {
        throw new ApiError("FORBIDDEN", "Forbidden", { status: 403 });
      }),
    });
    const store = createMembersStore({ api });
    await store.actions.load(CTX);

    const ok = await store.actions.removeMember(USER_2, CTX);

    expect(ok).toBe(false);
    expect(store.getState().members).toEqual([MEMBER_1, MEMBER_2]);
    expect(store.getState().pendingUsers).toEqual([]);
    expect(store.getState().toast).toMatch(/forbidden/i);
  });
});
