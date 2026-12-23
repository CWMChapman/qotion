import type { UserId, WorkspaceId } from "@tn/core/contracts";
import type { AccessFacts } from "@tn/core/domain";
import { describe, expect, it, vi } from "vitest";
import { subjectOf, systemCtx, type ActorCtx, type ServiceCtx } from "../../db/ctx.ts";
import { assertEveryMethodIsOp, isOp, op, selfOp } from "./op.ts";

const WS = "00000000-0000-7000-8000-000000000001" as WorkspaceId;
const USER = "00000000-0000-7000-8000-000000000002" as UserId;
const NOW = new Date("2026-01-01T00:00:00.000Z");
const base = { accountIndex: 0, sessionId: "s", requestId: "r", clientMutationId: "c", now: NOW };

const userCtx: ServiceCtx = { ...base, actor: { kind: "user", userId: USER }, workspaceId: WS };
const agentCtx: ServiceCtx = {
  ...base,
  actor: { kind: "agent", userId: USER, clientId: "mcp", scope: "read" },
  workspaceId: WS,
};
const sysCtx = systemCtx({ workspaceId: WS, requestId: "r", now: NOW, newId: () => "id" });

const factsWith = (role: "owner" | "admin" | "member" | null) => async (): Promise<AccessFacts> => ({
  workspaceId: WS,
  membership: role === null ? null : { role },
});

describe("op", () => {
  it("membership null → NOT_FOUND, run not called", async () => {
    const run = vi.fn(async () => 1);
    await expect(op("workspace.read", factsWith(null), run)(userCtx, undefined)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("can() false → FORBIDDEN", async () => {
    const run = vi.fn(async () => 1);
    await expect(
      op("workspace.manage_members", factsWith("member"), run)(userCtx, undefined),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(run).not.toHaveBeenCalled();
  });

  it("allowed → run gets the facts", async () => {
    const run = vi.fn(async (_c: ServiceCtx, input: number, f: AccessFacts) => `${input}:${f.membership?.role}`);
    await expect(op("workspace.read", factsWith("member"), run)(userCtx, 7)).resolves.toBe("7:member");
  });

  it("agent actor is checked by can()", async () => {
    const run = vi.fn(async () => 1);
    await expect(op("workspace.manage_members", factsWith("owner"), run)(agentCtx, undefined)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("system actor: run without can() and without facts", async () => {
    const facts = vi.fn(async (ctx: ServiceCtx): Promise<AccessFacts> => {
      subjectOf(ctx);
      return { workspaceId: WS, membership: null };
    });
    const run = vi.fn(async (_c: ServiceCtx, _i: undefined, f: AccessFacts) => f);
    const result = await op("workspace.manage_members", facts, run)(sysCtx, undefined);
    expect(facts).not.toHaveBeenCalled();
    expect(result).toEqual({ workspaceId: WS, membership: null });
  });
});

describe("op tenancy and system-actor guards", () => {
  const OTHER = "00000000-0000-7000-8000-0000000000ff" as WorkspaceId;

  it("facts for another workspace → NOT_FOUND even with an owner membership, run not called", async () => {
    const run = vi.fn(async () => 1);
    const facts = async (): Promise<AccessFacts> => ({ workspaceId: OTHER, membership: { role: "owner" } });
    await expect(op("workspace.read", facts, run)(userCtx, undefined)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ["literal", { ...userCtx, actor: { kind: "system" } } as ServiceCtx],
    ["JSON round trip", JSON.parse(JSON.stringify(sysCtx)) as ServiceCtx],
  ])("forged system actor (%s) is rejected; facts and run not called", async (_name, ctx) => {
    const facts = vi.fn(factsWith("owner"));
    const run = vi.fn(async () => 1);
    await expect(op("workspace.manage_members", facts, run)(ctx, undefined)).rejects.toThrow("forged");
    expect(facts).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("selfOp", () => {
  it("runs for a user", async () => {
    const run = vi.fn(async (ctx: ActorCtx & { actor: { kind: "user" } }) => ctx.actor.userId);
    await expect(selfOp(run)(userCtx, undefined)).resolves.toBe(USER);
  });

  it.each([
    ["agent", agentCtx],
    ["system", sysCtx],
  ])("%s → FORBIDDEN", async (_name, ctx) => {
    const run = vi.fn(async () => 1);
    await expect(selfOp(run)(ctx, undefined)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("isOp / assertEveryMethodIsOp", () => {
  const guarded = op("workspace.read", factsWith("member"), async () => 1);
  const self = selfOp(async () => 1);

  it("isOp recognises op and selfOp only", () => {
    expect(isOp(guarded)).toBe(true);
    expect(isOp(self)).toBe(true);
    expect(isOp(async () => 1)).toBe(false);
    expect(isOp({})).toBe(false);
    expect(isOp(null)).toBe(false);
  });

  it("passes when every method is guarded", () => {
    expect(() => assertEveryMethodIsOp({ a: guarded, b: self })).not.toThrow();
  });

  it("recurses into nested plain objects and names the dotted path", () => {
    expect(() => assertEveryMethodIsOp({ a: guarded, sub: { b: async () => 1 } })).toThrow("unguarded: sub.b");
    expect(() => assertEveryMethodIsOp({ sub: { deep: { c: self } } })).not.toThrow();
  });

  it("rejects class instances and non-op values", () => {
    class Svc {
      get = async (): Promise<number> => 1;
    }
    expect(() => assertEveryMethodIsOp({ svc: new Svc() })).toThrow("unguarded: svc");
    expect(() => assertEveryMethodIsOp({ n: 1 })).toThrow("unguarded: n");
  });

  it("throws naming the unguarded method", () => {
    expect(() => assertEveryMethodIsOp({ a: guarded, b: async () => 1 })).toThrow("unguarded: b");
  });
});
