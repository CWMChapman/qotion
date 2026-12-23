import type { TeamId, TeamRole, TeamVisibility, TokenScope, UserId, WorkspaceId, WorkspaceRole } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { AGENT_ACCESS, AGENT_DENIED_ACTIONS, ALL_ACTIONS, can, type AccessFacts, type Action, type Actor } from "./index.ts";

const USER_ID = "00000000-0000-4000-8000-000000000001" as UserId;
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000002" as WorkspaceId;
const TEAM_ID = "00000000-0000-4000-8000-000000000003" as TeamId;

const userActor: Actor = { kind: "user", userId: USER_ID };
const agentRead: Actor = { kind: "agent", userId: USER_ID, clientId: "mcp-1", scope: "read" };
const agentWrite: Actor = { kind: "agent", userId: USER_ID, clientId: "mcp-1", scope: "read_write" };

const WORKSPACE_ROLES: readonly WorkspaceRole[] = ["owner", "admin", "member"];

type TeamSpec = { visibility: TeamVisibility; role: TeamRole | null } | undefined;

const TEAM_STATES: readonly TeamSpec[] = [
  undefined,
  { visibility: "open", role: null },
  { visibility: "open", role: "member" },
  { visibility: "open", role: "owner" },
  { visibility: "closed", role: null },
  { visibility: "closed", role: "member" },
  { visibility: "closed", role: "owner" },
  { visibility: "private", role: null },
  { visibility: "private", role: "member" },
  { visibility: "private", role: "owner" },
];

const EXPECTED_USER_POLICY: Record<Action, (wsRole: WorkspaceRole, team: TeamSpec) => boolean> = {
  "workspace.read": () => true,
  "workspace.update": (wsRole) => wsRole === "owner" || wsRole === "admin",
  "workspace.delete": (wsRole) => wsRole === "owner",
  "workspace.manage_members": (wsRole) => wsRole === "owner" || wsRole === "admin",
  "workspace.manage_invites": (wsRole) => wsRole === "owner" || wsRole === "admin",
  "workspace.manage_tokens": () => true,
  "workspace.manage_grants": () => true,
  "workspace.list_members": () => true,
  "workspace.list_member_names": () => true,
  "team.create": () => true,
  "team.read": (_wsRole, team) => team !== undefined && (team.visibility !== "private" || team.role !== null),
  "team.join": (_wsRole, team) => team !== undefined && team.visibility === "open",
  "team.request_join": (_wsRole, team) =>
    team !== undefined && team.visibility === "closed" && team.role === null,
  "team.manage": (wsRole, team) =>
    team !== undefined && (wsRole === "owner" || wsRole === "admin" || team.role === "owner"),
  "page.read": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "page.create": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "page.update": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "page.move": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "page.trash": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "page.restore": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "page.delete_forever": (wsRole, team) =>
    team !== undefined &&
    (team.visibility === "open" || team.role !== null) &&
    (wsRole === "owner" || wsRole === "admin" || team.role === "owner"),
  "comment.read": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "comment.create": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "comment.resolve": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "comment.update": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
  "comment.delete": (_wsRole, team) => team !== undefined && (team.visibility === "open" || team.role !== null),
};

const EXPECTED_AGENT_READ = new Set<Action>(["workspace.read", "workspace.list_member_names", "team.read", "page.read", "comment.read"]);
const EXPECTED_AGENT_WRITE = new Set<Action>([
  "workspace.read",
  "workspace.list_member_names",
  "team.read",
  "page.read",
  "page.create",
  "page.update",
  "page.move",
  "page.trash",
  "page.restore",
  "comment.read",
  "comment.create",
  "comment.resolve",
  "comment.update",
  "comment.delete",
]);

function facts(role: WorkspaceRole | null, team?: { visibility: TeamVisibility; role: TeamRole | null }): AccessFacts {
  return {
    workspaceId: WORKSPACE_ID,
    membership: role ? { role } : null,
    team: team
      ? {
          id: TEAM_ID,
          visibility: team.visibility,
          membership: team.role ? { role: team.role } : null,
        }
      : undefined,
  };
}

const MATRIX_ROWS = (
  [
    { name: "user", actor: userActor },
    { name: "agent:read", actor: agentRead },
    { name: "agent:read_write", actor: agentWrite },
  ] as const
).flatMap(({ name, actor }) =>
  ALL_ACTIONS.flatMap((action) =>
    WORKSPACE_ROLES.flatMap((wsRole) =>
      TEAM_STATES.map((team) => {
        const userOk = EXPECTED_USER_POLICY[action](wsRole, team);
        const actorOk =
          name === "user"
            ? true
            : name === "agent:read"
              ? EXPECTED_AGENT_READ.has(action)
              : EXPECTED_AGENT_WRITE.has(action);
        return {
          label: `${name} | ${action} | ws=${wsRole} | team=${team ? `${team.visibility}/${team.role ?? "none"}` : "none"}`,
          actor,
          action,
          wsRole,
          team,
          expected: userOk && actorOk,
        };
      }),
    ),
  ),
);

describe("can() — non-member", () => {
  it.each(ALL_ACTIONS)("denies %s when workspace membership is null", (action) => {
    expect(can(userActor, action, facts(null, { visibility: "open", role: "owner" }))).toBe(false);
    expect(can(agentWrite, action, facts(null, { visibility: "open", role: "owner" }))).toBe(false);
  });
});

describe("can() — full policy matrix (1,800 cells)", () => {
  it.each(MATRIX_ROWS)("$label -> $expected", ({ actor, action, wsRole, team, expected }) => {
    expect(can(actor, action, facts(wsRole, team))).toBe(expected);
  });

  it.each(["owner", "admin"] as const)(
    "private team + ws %s non-team-member -> team.read false",
    (wsRole) => {
      expect(can(userActor, "team.read", facts(wsRole, { visibility: "private", role: null }))).toBe(false);
    },
  );
});

describe("can() — agent default-deny (members)", () => {
  // Later features add their own agent rows explicitly with a named reason.
  it.each(ALL_ACTIONS)("every action %s has an AGENT_ACCESS entry and read_write agent obeys it", (action) => {
    expect(Object.hasOwn(AGENT_ACCESS, action)).toBe(true);
    const openOwner = facts("owner", { visibility: "open", role: "owner" });
    const closedNonMember = facts("owner", { visibility: "closed", role: null });
    const actionFacts = action === "team.request_join" ? closedNonMember : openOwner;
    expect(can(agentWrite, action, actionFacts)).toBe(AGENT_ACCESS[action] !== "never");
  });

  it.each([
    "workspace.list_members",
    "workspace.manage_members",
    "workspace.manage_invites",
    "workspace.manage_tokens",
    "workspace.manage_grants",
    "team.request_join",
  ] as const)("denies %s for read_write agent", (action) => {
    const actionFacts =
      action === "team.request_join"
        ? facts("owner", { visibility: "closed", role: null })
        : facts("owner", { visibility: "open", role: "owner" });
    expect(can(agentWrite, action, actionFacts)).toBe(false);
  });
});

describe("can() — MCP agent and token actions (MCP)", () => {
  const openOwner = facts("member", { visibility: "open", role: "owner" });

  it.each([agentRead, agentWrite])("agent ($scope) allowed workspace.list_member_names", (actor) => {
    expect(can(actor, "workspace.list_member_names", openOwner)).toBe(true);
  });

  it.each(["workspace.list_members", "workspace.manage_tokens", "workspace.manage_grants"] as const)(
    "agent (both scopes) denied %s",
    (action) => {
      expect(can(agentRead, action, openOwner)).toBe(false);
      expect(can(agentWrite, action, openOwner)).toBe(false);
    },
  );

  it.each(["page.create", "page.update", "page.trash"] as const)("scope read denies %s", (action) => {
    expect(can(agentRead, action, openOwner)).toBe(false);
  });

  it("scope read_write allows page.create", () => {
    expect(can(agentWrite, "page.create", openOwner)).toBe(true);
  });

  it.each(WORKSPACE_ROLES)("user with role %s may manage tokens and grants and list member names", (role) => {
    for (const action of ["workspace.manage_tokens", "workspace.manage_grants", "workspace.list_member_names"] as const) {
      expect(can(userActor, action, facts(role))).toBe(true);
    }
  });
});

describe("can() — agent classifications and S7", () => {
  it("AGENT_DENIED_ACTIONS matches AGENT_ACCESS never entries", () => {
    const neverKeys = ALL_ACTIONS.filter((a) => AGENT_ACCESS[a] === "never");
    expect(AGENT_DENIED_ACTIONS).toEqual(neverKeys);
    expect(AGENT_DENIED_ACTIONS).toContain("page.delete_forever");
  });

  it.each(ALL_ACTIONS)("read-scope agent allows %s iff AGENT_ACCESS is read", (action) => {
    const ownerOpenOwner = facts("owner", { visibility: "open", role: "owner" });
    expect(can(agentRead, action, ownerOpenOwner)).toBe(AGENT_ACCESS[action] === "read");
  });

  it.each(WORKSPACE_ROLES)("denies page.delete_forever for read_write agent (ws=%s, team owner)", (wsRole) => {
    expect(can(agentWrite, "page.delete_forever", facts(wsRole, { visibility: "open", role: "owner" }))).toBe(false);
  });
});

describe("can() — out-of-contract fail-closed guards (S1–S5)", () => {
  const openOwner = { visibility: "open" as const, role: "owner" as const };

  it.each(["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__", "page.bogus", ""])(
    "S1: denies unknown or prototype action %j without throwing",
    (action) => {
      expect(can(userActor, action as Action, facts("owner", openOwner))).toBe(false);
    },
  );

  it("S2: unknown or missing token scope gets read-only access", () => {
    const adminScopeActor = { ...agentWrite, scope: "admin" as TokenScope };
    const missingScopeActor = { ...agentWrite, scope: undefined as never };
    expect(can(adminScopeActor, "page.update", facts("owner", openOwner))).toBe(false);
    expect(can(missingScopeActor, "page.update", facts("owner", openOwner))).toBe(false);
    expect(can(adminScopeActor, "page.read", facts("owner", openOwner))).toBe(true);
    expect(can(missingScopeActor, "page.read", facts("owner", openOwner))).toBe(true);
  });

  it.each(ALL_ACTIONS)("S3: denies unknown workspace role guest and empty membership for %s", (action) => {
    expect(can(userActor, action, facts("guest" as WorkspaceRole, openOwner))).toBe(false);
    expect(
      can(userActor, action, {
        workspaceId: WORKSPACE_ID,
        membership: {} as never,
        team: { id: TEAM_ID, visibility: "open", membership: { role: "owner" } },
      }),
    ).toBe(false);
  });

  it.each(ALL_ACTIONS)("S4: denies unknown actor kind for %s", (action) => {
    const systemActor = { kind: "system", userId: USER_ID } as never;
    expect(can(systemActor, action, facts("owner", openOwner))).toBe(false);
  });

  it("S5: denies team.read for unknown team visibility when non-member", () => {
    expect(can(userActor, "team.read", facts("member", { visibility: "secret" as TeamVisibility, role: null }))).toBe(
      false,
    );
  });
});

describe("can() — page facts without a team", () => {
  const PAGE_ACTIONS = ALL_ACTIONS.filter((action) => action.startsWith("page."));

  it.each(PAGE_ACTIONS)("denies %s when facts.team is undefined, even for an owner", (action) => {
    for (const wsRole of WORKSPACE_ROLES) {
      expect(can(userActor, action, facts(wsRole))).toBe(false);
      expect(can(agentWrite, action, facts(wsRole))).toBe(false);
    }
  });

  it.each(PAGE_ACTIONS)("allows %s for an owner once an open team is present, so the denial above is the missing team", (action) => {
    expect(can(userActor, action, facts("owner", { visibility: "open", role: null }))).toBe(true);
  });
});
