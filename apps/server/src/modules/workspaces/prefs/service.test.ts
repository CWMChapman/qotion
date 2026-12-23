import crypto from "node:crypto";
import { DEFAULT_THEME, type ThemePrefs, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { systemCtx, type ActorCtx } from "../../../db/ctx.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { userPrefs } from "../tables.ts";
import { createPrefsService } from "./service.ts";

const db = getTestDb();
const FIXED_NOW = new Date("2026-06-01T12:00:00.000Z");
const DUMMY_WS = "00000000-0000-7000-8000-000000000001" as WorkspaceId;

function makeUserCtx(userId: UserId): ActorCtx {
  return {
    actor: { kind: "user", userId },
    accountIndex: 0,
    sessionId: "test-session",
    requestId: "req-1",
    clientMutationId: "mut-1",
    now: FIXED_NOW,
  };
}

describe("prefs service", () => {
  const service = createPrefsService({ pool: db.pool, orm: db.orm });
  let primaryUserId: Awaited<ReturnType<typeof seedUser>>["id"];
  let corruptUserId: Awaited<ReturnType<typeof seedUser>>["id"];
  let freshUserId: Awaited<ReturnType<typeof seedUser>>["id"];

  beforeAll(async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const primary = await seedUser(db, { email: `prefs-p-${suffix}@test.local`, name: "Primary" });
    const corrupt = await seedUser(db, { email: `prefs-c-${suffix}@test.local`, name: "Corrupt" });
    const fresh = await seedUser(db, { email: `prefs-f-${suffix}@test.local`, name: "Fresh" });
    primaryUserId = primary.id;
    corruptUserId = corrupt.id;
    freshUserId = fresh.id;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("assertEveryMethodIsOp passes", () => {
    expect(() => assertEveryMethodIsOp({ ...service })).not.toThrow();
  });

  it("first get returns DEFAULT_THEME at version 0, put increments to 1, stale ifMatch: 0 rejects", async () => {
    const ctx = makeUserCtx(primaryUserId);
    const initial = await service.get(ctx);
    expect(initial).toEqual({ theme: DEFAULT_THEME, version: 0 });

    const darkTeal: ThemePrefs = { v: 1, mode: "dark", accent: "teal", level: "l2" };
    const saved = await service.put(ctx, { theme: darkTeal });
    expect(saved).toEqual({ theme: darkTeal, version: 1 });

    const reloaded = await service.get(ctx);
    expect(reloaded).toEqual({ theme: darkTeal, version: 1 });

    await expect(
      service.put(ctx, { theme: { v: 1, mode: "light", accent: "blue", level: "l1" }, ifMatch: 0 }),
    ).rejects.toMatchObject({ code: "STALE_VERSION" });

    const updated = await service.put(ctx, {
      theme: { v: 1, mode: "light", accent: "rose", level: "l3" },
      ifMatch: 1,
    });
    expect(updated).toEqual({
      theme: { v: 1, mode: "light", accent: "rose", level: "l3" },
      version: 2,
    });

    await expect(
      service.put(ctx, { theme: darkTeal, ifMatch: 1 }),
    ).rejects.toMatchObject({ code: "STALE_VERSION" });
  });

  it("ifMatch: 0 succeeds on a fresh user, while ifMatch > 0 rejects as STALE_VERSION", async () => {
    const ctx = makeUserCtx(freshUserId);
    const theme: ThemePrefs = { v: 1, mode: "dark", accent: "green", level: "l1" };

    await expect(service.put(ctx, { theme, ifMatch: 2 })).rejects.toMatchObject({
      code: "STALE_VERSION",
    });

    const created = await service.put(ctx, { theme, ifMatch: 0 });
    expect(created).toEqual({ theme, version: 1 });
  });

  it("corrupt stored JSON falls back to defaults without throwing", async () => {
    const ctx = makeUserCtx(corruptUserId);
    await db.orm.insert(userPrefs).values({
      userId: corruptUserId,
      theme: { mode: "neon", accent: "teal", level: 99 },
      version: 3,
      updatedAt: FIXED_NOW,
    });

    const partial = await service.get(ctx);
    expect(partial).toEqual({
      theme: { v: 1, mode: DEFAULT_THEME.mode, accent: "teal", level: DEFAULT_THEME.level },
      version: 3,
    });

    await db.orm
      .update(userPrefs)
      .set({ theme: "not-an-object" })
      .where(eq(userPrefs.userId, corruptUserId));

    const completelyInvalid = await service.get(ctx);
    expect(completelyInvalid).toEqual({ theme: DEFAULT_THEME, version: 3 });
  });

  it("reads an old unchosen blue as neutral, and keeps a blue saved since", async () => {
    const ctx = makeUserCtx(corruptUserId);
    await db.orm
      .update(userPrefs)
      .set({ theme: { v: 1, mode: "dark", accent: "blue", level: "l1" } })
      .where(eq(userPrefs.userId, corruptUserId));
    const legacy = await service.get(ctx);
    expect(legacy.theme.accent).toBe("neutral");

    await service.put(ctx, { theme: { v: 1, mode: "dark", accent: "blue", level: "l1" } });
    expect((await service.get(ctx)).theme.accent).toBe("blue");
  });

  it("rejects agent and system actors with FORBIDDEN", async () => {
    const agentCtx: ActorCtx = {
      ...makeUserCtx(primaryUserId),
      actor: { kind: "agent", userId: primaryUserId, clientId: "mcp", scope: "read_write" },
    };
    const sysCtx = systemCtx({
      workspaceId: DUMMY_WS,
      requestId: "req-sys",
      now: FIXED_NOW,
      newId: () => "mut-sys",
    });

    await expect(service.get(agentCtx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.put(agentCtx, { theme: DEFAULT_THEME })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(service.setLastWorkspace(agentCtx, { workspaceId: DUMMY_WS })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(service.get(sysCtx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.put(sysCtx, { theme: DEFAULT_THEME })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(service.setLastWorkspace(sysCtx, { workspaceId: DUMMY_WS })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("setLastWorkspace throws NOT_FOUND for a non-existent or non-member workspace", async () => {
    const ctx = makeUserCtx(primaryUserId);
    await expect(service.setLastWorkspace(ctx, { workspaceId: DUMMY_WS })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
