import type { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { AccessFacts } from "@tn/core/domain";
import { describe, expect, it, vi } from "vitest";
import type { ServiceCtx } from "../../db/ctx.ts";
import type { WorkspaceAccess } from "./access.ts";
import { createTeamGate } from "./team-gate.ts";

const WS = "00000000-0000-7000-8000-000000000001" as WorkspaceId;
const USER = "00000000-0000-7000-8000-000000000002" as UserId;
const TEAM = "00000000-0000-7000-8000-000000000003" as TeamId;
const NOW = new Date("2026-01-01T00:00:00.000Z");
const base = { accountIndex: 0, sessionId: "s", requestId: "r", clientMutationId: "c", now: NOW };

const userCtx: ServiceCtx = { ...base, actor: { kind: "user", userId: USER }, workspaceId: WS };
const agentCtx: ServiceCtx = {
  ...base,
  actor: { kind: "agent", userId: USER, clientId: "mcp", scope: "read_write" },
  workspaceId: WS,
};

function fakeAccess(facts: AccessFacts): Pick<WorkspaceAccess, "accessFacts"> {
  return {
    accessFacts: vi.fn(async () => facts),
  };
}

describe("createTeamGate", () => {
  it("private team + ws admin non-team-member → NOT_FOUND", async () => {
    const gate = createTeamGate(
      fakeAccess({
        workspaceId: WS,
        membership: { role: "admin" },
        team: { id: TEAM, visibility: "private", membership: null },
      }),
    );
    await expect(gate.teamFacts(userCtx, { teamId: TEAM })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("unknown team → NOT_FOUND", async () => {
    const gate = createTeamGate(
      fakeAccess({
        workspaceId: WS,
        membership: { role: "owner" },
      }),
    );
    await expect(gate.teamFacts(userCtx, { teamId: TEAM })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("open team → returns facts", async () => {
    const facts: AccessFacts = {
      workspaceId: WS,
      membership: { role: "member" },
      team: { id: TEAM, visibility: "open", membership: null },
    };
    const gate = createTeamGate(fakeAccess(facts));
    await expect(gate.teamFacts(userCtx, { teamId: TEAM })).resolves.toEqual(facts);
  });

  it("closed team, non-member of team → returns facts (read allowed)", async () => {
    const facts: AccessFacts = {
      workspaceId: WS,
      membership: { role: "member" },
      team: { id: TEAM, visibility: "closed", membership: null },
    };
    const gate = createTeamGate(fakeAccess(facts));
    await expect(gate.teamFacts(userCtx, { teamId: TEAM })).resolves.toEqual(facts);
  });

  it("ws non-member → returns facts with membership: null (so op 404s)", async () => {
    const facts: AccessFacts = {
      workspaceId: WS,
      membership: null,
    };
    const gate = createTeamGate(fakeAccess(facts));
    await expect(gate.teamFacts(userCtx, { teamId: TEAM })).resolves.toEqual(facts);
  });

  it("agent actor on a private team (non-member) → NOT_FOUND", async () => {
    const gate = createTeamGate(
      fakeAccess({
        workspaceId: WS,
        membership: { role: "owner" },
        team: { id: TEAM, visibility: "private", membership: null },
      }),
    );
    await expect(gate.teamFacts(agentCtx, { teamId: TEAM })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("workspaceFacts delegates to access.accessFacts(subjectOf(ctx))", async () => {
    const facts: AccessFacts = { workspaceId: WS, membership: { role: "member" } };
    const access = fakeAccess(facts);
    const gate = createTeamGate(access);
    await expect(gate.workspaceFacts(userCtx)).resolves.toEqual(facts);
    expect(access.accessFacts).toHaveBeenCalledWith({ userId: USER, workspaceId: WS });
  });
});
