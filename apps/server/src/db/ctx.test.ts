import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { actorId, isSystemActor, subjectOf, systemCtx, type CtxActor } from "./ctx.ts";

const WS = "00000000-0000-7000-8000-000000000001" as WorkspaceId;
const USER = "00000000-0000-7000-8000-000000000002" as UserId;
const NOW = new Date("2026-01-01T00:00:00.000Z");

describe("ctx", () => {
  it("systemCtx: actor id system, minted clientMutationId, no account or session", () => {
    const ctx = systemCtx({ workspaceId: WS, requestId: "r1", now: NOW, newId: () => "minted" });
    expect(actorId(ctx.actor)).toBe("system");
    expect(ctx).toMatchObject({ clientMutationId: "minted", accountIndex: null, sessionId: null, workspaceId: WS });
  });

  it("systemCtx keeps a given clientMutationId", () => {
    const ctx = systemCtx({ workspaceId: WS, requestId: "r1", now: NOW, newId: () => "x", clientMutationId: "given" });
    expect(ctx.clientMutationId).toBe("given");
  });

  it("subjectOf(systemCtx) throws", () => {
    const ctx = systemCtx({ workspaceId: WS, requestId: "r1", now: NOW, newId: () => "x" });
    expect(() => subjectOf(ctx)).toThrow();
  });

  it("a system-shaped actor not minted by systemCtx is not a system actor (literal, JSON round trip)", () => {
    const ctx = systemCtx({ workspaceId: WS, requestId: "r1", now: NOW, newId: () => "x" });
    const forged: CtxActor = { kind: "system" };
    const revived = (JSON.parse(JSON.stringify(ctx)) as { actor: CtxActor }).actor;
    expect(isSystemActor(ctx.actor)).toBe(true);
    expect(isSystemActor({ ...ctx }.actor)).toBe(true);
    expect(isSystemActor(forged)).toBe(false);
    expect(isSystemActor(revived)).toBe(false);
    expect(() => actorId(forged)).toThrow("forged");
    expect(Object.isFrozen(ctx.actor)).toBe(true);
  });

  it("user and agent actors map to their user", () => {
    const base = { accountIndex: 0, sessionId: "s", requestId: "r", clientMutationId: "c", now: NOW, workspaceId: WS };
    const user = { ...base, actor: { kind: "user", userId: USER } } as const;
    const agent = { ...base, actor: { kind: "agent", userId: USER, clientId: "mcp", scope: "read" } } as const;
    expect(subjectOf(user)).toEqual({ userId: USER, workspaceId: WS });
    expect(subjectOf(agent)).toEqual({ userId: USER, workspaceId: WS });
    expect(actorId(agent.actor)).toBe(USER);
  });
});
