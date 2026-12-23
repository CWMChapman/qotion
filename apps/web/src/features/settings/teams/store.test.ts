import { describe, expect, it, vi } from "vitest";
import {
  TeamId,
  UserId,
  WorkspaceId,
  type Member,
  type TeamJoinRequest,
  type TeamListItem,
  type TeamMember,
} from "@tn/core/contracts";
import type { TeamsApi, TeamsContext } from "./api.ts";
import { createTeamsStore } from "./store.ts";

const USER_1 = UserId.parse("01950000-0000-7000-8000-000000000001");
const USER_2 = UserId.parse("01950000-0000-7000-8000-000000000002");
const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const TEAM_OPEN = TeamId.parse("01950000-0000-7000-8000-000000000021");
const TEAM_CLOSED = TeamId.parse("01950000-0000-7000-8000-000000000022");

const CTX: TeamsContext = { account: 0, userId: USER_1, workspaceId: WS_ID };

const OPEN_TEAM: TeamListItem = {
  id: TEAM_OPEN,
  name: "General",
  icon: null,
  visibility: "open",
  kind: "team",
  memberCount: 1,
  myRole: "owner",
  requested: false,
};

const CLOSED_TEAM: TeamListItem = {
  id: TEAM_CLOSED,
  name: "Design",
  icon: "🎨",
  visibility: "closed",
  kind: "team",
  memberCount: 2,
  myRole: null,
  requested: false,
};

const WS_MEMBERS: Member[] = [
  {
    userId: USER_1,
    name: "Ada Lovelace",
    email: "ada@example.com",
    image: null,
    role: "owner",
    joinedAt: "2026-12-09T10:00:00.000Z",
  },
  {
    userId: USER_2,
    name: "Grace Hopper",
    email: "grace@example.com",
    image: null,
    role: "member",
    joinedAt: "2026-12-09T10:00:00.000Z",
  },
];

const TEAM_MEMBERS: TeamMember[] = [
  { userId: USER_1, name: "Ada Lovelace", image: null, role: "owner" },
];

const PENDING_REQUESTS: TeamJoinRequest[] = [
  { userId: USER_2, name: "Grace Hopper", image: null, createdAt: "2026-12-09T11:00:00.000Z" },
];

function makeFakeApi(overrides: Partial<TeamsApi> = {}): TeamsApi {
  return {
    listTeams: vi.fn().mockResolvedValue([OPEN_TEAM, CLOSED_TEAM]),
    createTeam: vi.fn().mockResolvedValue(OPEN_TEAM),
    updateTeam: vi.fn().mockResolvedValue(OPEN_TEAM),
    removeTeam: vi.fn().mockResolvedValue(undefined),
    listWorkspaceMembers: vi.fn().mockResolvedValue(WS_MEMBERS),
    listTeamMembers: vi.fn().mockResolvedValue(TEAM_MEMBERS),
    addTeamMember: vi.fn().mockResolvedValue({ userId: USER_2, name: "Grace Hopper", image: null, role: "member" }),
    updateTeamMemberRole: vi.fn().mockResolvedValue({ userId: USER_2, name: "Grace Hopper", image: null, role: "owner" }),
    removeTeamMember: vi.fn().mockResolvedValue(undefined),
    joinTeam: vi.fn().mockResolvedValue({ status: "requested" }),
    listJoinRequests: vi.fn().mockResolvedValue(PENDING_REQUESTS),
    approveJoinRequest: vi.fn().mockResolvedValue(undefined),
    denyJoinRequest: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("teamsStore", () => {
  it("sets requested=true when joining a closed team returns requested", async () => {
    const api = makeFakeApi({
      joinTeam: vi.fn().mockResolvedValue({ status: "requested" }),
    });
    const store = createTeamsStore({ api });
    await store.actions.load(CTX);

    await store.actions.joinTeam(TEAM_CLOSED);

    const closed = store.getState().teams.find((t) => t.id === TEAM_CLOSED);
    expect(closed?.requested).toBe(true);
    expect(closed?.myRole).toBeNull();
    expect(closed?.memberCount).toBe(2);
  });

  it("sets myRole=member and bumps memberCount when joining an open team returns joined", async () => {
    const openUnjoined: TeamListItem = { ...OPEN_TEAM, myRole: null, memberCount: 1 };
    const api = makeFakeApi({
      listTeams: vi.fn().mockResolvedValue([openUnjoined]),
      joinTeam: vi.fn().mockResolvedValue({ status: "joined" }),
    });
    const store = createTeamsStore({ api });
    await store.actions.load(CTX);

    await store.actions.joinTeam(TEAM_OPEN);

    const open = store.getState().teams.find((t) => t.id === TEAM_OPEN);
    expect(open?.myRole).toBe("member");
    expect(open?.requested).toBe(false);
    expect(open?.memberCount).toBe(2);
  });

  it("approveRequest removes the request and bumps memberCount", async () => {
    const api = makeFakeApi();
    const store = createTeamsStore({ api });
    await store.actions.load(CTX);
    await store.actions.selectTeam(TEAM_CLOSED);

    expect(store.getState().requestsByTeam[TEAM_CLOSED]).toHaveLength(1);
    expect(store.getState().teams.find((t) => t.id === TEAM_CLOSED)?.memberCount).toBe(2);

    await store.actions.approveRequest({ teamId: TEAM_CLOSED, userId: USER_2 });

    expect(store.getState().requestsByTeam[TEAM_CLOSED]).toEqual([]);
    expect(store.getState().teams.find((t) => t.id === TEAM_CLOSED)?.memberCount).toBe(3);
    expect(store.getState().membersByTeam[TEAM_CLOSED]?.some((m) => m.userId === USER_2)).toBe(true);
  });
});
