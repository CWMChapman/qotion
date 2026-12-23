import { API_TOKEN_PATTERN } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { activity } from "../../../db/tables.ts";
import { newId } from "../../../ids.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { apiTokens } from "../tables.ts";
import { createTestWorkspaces, seedMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createApiTokenService } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const service = createApiTokenService({
  db,
  write: w.write,
  access: w.access,
  now: () => FIXED_NOW,
  newId,
});

afterAll(async () => {
  await closeTestDb();
});

describe("apiTokenService", () => {
  it("assertEveryMethodIsOp passes", () => {
    assertEveryMethodIsOp(service);
  });

  it("stores only hash + prefix (no raw token in api_tokens or activity) and safe diff", async () => {
    const ws = await seedWorkspace(db);
    const created = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      name: "CI agent",
      scope: "read",
    });

    expect(created.token).not.toBeNull();
    const raw = created.token ?? "";
    expect(raw).toMatch(API_TOKEN_PATTERN);
    expect(created.info.prefix).toBe(raw.slice(0, 12));

    const [tokenRow] = await db.orm.select().from(apiTokens).where(eq(apiTokens.id, created.info.id));
    expect(tokenRow).toBeDefined();
    expect(tokenRow?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(tokenRow)).not.toContain(raw);

    const [actRow] = await db.orm
      .select()
      .from(activity)
      .where(and(eq(activity.workspaceId, ws.workspaceId), eq(activity.targetId, created.info.id)));
    expect(actRow).toBeDefined();
    expect(actRow?.verb).toBe("api_token.created");
    expect(actRow?.teamId).toBeNull();
    expect(actRow?.event).toBeNull();
    expect(actRow?.diff).toEqual({
      v: 1,
      tokenId: created.info.id,
      name: "CI agent",
      scope: "read",
    });
    expect(JSON.stringify(actRow)).not.toContain(raw);
    expect(JSON.stringify(actRow)).not.toContain(tokenRow?.tokenHash ?? "x");
    expect(JSON.stringify(actRow)).not.toContain(created.info.prefix);
  });

  it("enforces 20-active token cap per (user, workspace) with VALIDATION_FAILED TOKEN_LIMIT", async () => {
    const ws = await seedWorkspace(db);
    for (let i = 0; i < 20; i += 1) {
      await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        name: `tok-${i}`,
        scope: "read",
      });
    }

    await expect(
      service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        name: "tok-21",
        scope: "read",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "TOKEN_LIMIT" } });
  });

  it("replays create with same clientMutationId returning token: null and one row", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId, clientMutationId: "mut-replay-1" });
    const first = await service.create(ctx, { name: "Replay token", scope: "read_write" });
    const second = await service.create(ctx, { name: "Replay token", scope: "read_write" });

    expect(first.token).not.toBeNull();
    expect(second.token).toBeNull();
    expect(second.info).toEqual(first.info);

    const listed = await service.list(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), undefined);
    expect(listed.items).toHaveLength(1);
  });

  it("denies revoking another user's token with NOT_FOUND", async () => {
    const ws = await seedWorkspace(db);
    const { userId: otherId } = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const created = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      name: "Owner token",
      scope: "read",
    });

    await expect(
      service.revoke(userCtx({ userId: otherId, workspaceId: ws.workspaceId }), { tokenId: created.info.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("denies agent actor create with FORBIDDEN", async () => {
    const ws = await seedWorkspace(db);
    await expect(
      service.create(
        {
          ...userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }),
          actor: { kind: "agent", userId: ws.userId, clientId: "mcp-1", scope: "read_write" },
        },
        { name: "Agent token", scope: "read" },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects expiresAt in the past or more than one year in the future", async () => {
    const ws = await seedWorkspace(db);
    await expect(
      service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        name: "Past",
        scope: "read",
        expiresAt: new Date(FIXED_NOW.getTime() - 1000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    await expect(
      service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        name: "Too far",
        scope: "read",
        expiresAt: new Date(FIXED_NOW.getTime() + 400 * 24 * 60 * 60 * 1000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
