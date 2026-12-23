import type { DocBlock, PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createDb } from "../../../db/client.ts";
import { runInTx } from "../../../db/tx.ts";
import { loadEnv } from "../../../env.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createMentionHooks, type MentionsCreated } from "../mentions/hooks.ts";
import { mentions } from "../tables.ts";
import { createBodyMentionsHandler, type RecentEditorsFn } from "./handler.ts";

const db = getTestDb();

let workspaceId: WorkspaceId;
let ownerId: UserId;
let memberId: UserId;
let outsiderId: UserId;
let pageId: PageId;
let privatePageId: PageId;

const mentionBlock = (id: string, userId: UserId, children: DocBlock[] = []): DocBlock => ({
  id,
  type: "paragraph",
  content: [
    { type: "text", text: "Hi ", styles: {} },
    { type: "mention", props: { userId } },
  ],
  children,
});

const allBlockIds = (block: DocBlock): string[] => [block.id, ...block.children.flatMap(allBlockIds)];

async function loadBodyMentionRows(targetPageId: PageId) {
  return db.orm
    .select()
    .from(mentions)
    .where(and(eq(mentions.workspaceId, workspaceId), eq(mentions.pageId, targetPageId), isNull(mentions.commentId)));
}

beforeAll(async () => {
  const ws = await seedWorkspace(db);
  workspaceId = ws.workspaceId;
  ownerId = ws.userId;
  memberId = (await seedMember(db, { workspaceId })).userId;
  outsiderId = (await seedUser(db, { email: `outsider-${newId().slice(-12)}@example.test`, name: "Outsider" })).id;

  const privateTeamId = await seedTeam(db, { workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });

  pageId = await seedPage(db.orm, { workspaceId, teamId: ws.teamId, createdBy: ownerId });
  privatePageId = await seedPage(db.orm, { workspaceId, teamId: privateTeamId, createdBy: ownerId });
});

afterAll(async () => {
  await closeTestDb();
});

function setupHandler(opts: { editors?: UserId[]; now?: () => Date } = {}) {
  const emitted: MentionsCreated[] = [];
  const mentionHooks = createMentionHooks();
  mentionHooks.onMentionsCreated(async (_tx, event) => {
    emitted.push(event);
  });
  let clock = new Date("2026-12-09T10:00:00.000Z");
  const now = opts.now ?? (() => clock);
  const recentEditors: RecentEditorsFn = async () =>
    (opts.editors ?? []).map((userId) => ({ userId, lastAt: new Date(now().getTime() - 60_000) }));

  const handler = createBodyMentionsHandler({
    recentEditors,
    mentionHooks,
    now,
    newId,
  });

  return {
    emitted,
    setNow: (d: Date) => {
      clock = d;
    },
    /** `changed` defaults to every block id (a save that wrote all of them). */
    run: (targetPageId: PageId, blocks: readonly DocBlock[], changed?: readonly string[]) =>
      runInTx(db.pool, async (tx) => {
        const changedBlockIds = new Set(changed ?? blocks.flatMap(allBlockIds));
        await handler(tx, { workspaceId, pageId: targetPageId, blocks, changedBlockIds });
      }),
  };
}

describe("body-mentions handler", () => {
  it("inserts, deduplicates on re-derive, tombstones on removal, and revives within 24h without emit", async () => {
    const h = setupHandler({ editors: [ownerId] });
    const blocks = [mentionBlock("b1", memberId)];

    // 1. Add mention -> 1 row + 1 emit
    await h.run(pageId, blocks);
    expect(h.emitted).toHaveLength(1);
    expect(h.emitted[0]?.mentionIds).toHaveLength(1);
    let rows = await loadBodyMentionRows(pageId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: memberId,
      createdBy: ownerId,
      sourceKey: "body:b1",
      removedAt: null,
    });

    // 2. Same blocks again -> no emit
    await h.run(pageId, blocks);
    expect(h.emitted).toHaveLength(1);

    // 3. Remove mention -> tombstoned
    h.setNow(new Date("2026-12-09T10:05:00.000Z"));
    await h.run(pageId, []);
    expect(h.emitted).toHaveLength(1);
    rows = await loadBodyMentionRows(pageId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.removedAt).toEqual(new Date("2026-12-09T10:05:00.000Z"));

    // 4. Re-add within 24h -> revived without emit
    h.setNow(new Date("2026-12-09T10:10:00.000Z"));
    await h.run(pageId, blocks);
    expect(h.emitted).toHaveLength(1);
    rows = await loadBodyMentionRows(pageId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.removedAt).toBeNull();
  });

  it("extracts nested child block mentions, drops non-readers, and sets createdBy on sole self-mention", async () => {
    const h = setupHandler({ editors: [ownerId] });
    const nested: DocBlock[] = [
      {
        id: "parent-1",
        type: "bulletListItem",
        content: [{ type: "text", text: "Parent", styles: {} }],
        children: [mentionBlock("child-1", ownerId), mentionBlock("child-2", memberId), mentionBlock("child-3", outsiderId)],
      },
    ];

    await h.run(privatePageId, nested);
    expect(h.emitted).toHaveLength(1);
    expect(h.emitted[0]?.mentionIds).toHaveLength(1);

    const rows = await loadBodyMentionRows(privatePageId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: ownerId,
      createdBy: ownerId,
      sourceKey: "body:child-1",
      removedAt: null,
    });
  });

  it("names the newest recent editor other than the mentioned user as author", async () => {
    const multiPageId = await seedPage(db.orm, { workspaceId, teamId: (await seedTeam(db, { workspaceId, name: "Open2", visibility: "open" })), createdBy: ownerId });
    // Newest first, as the editors repo returns them.
    const h = setupHandler({ editors: [memberId, ownerId] });

    await h.run(multiPageId, [mentionBlock("b-multi", memberId), mentionBlock("b-other", ownerId)]);
    const rows = await loadBodyMentionRows(multiPageId);
    const authorOf = Object.fromEntries(rows.map((r) => [r.userId, r.createdBy]));
    expect(authorOf).toEqual({ [memberId]: ownerId, [ownerId]: memberId });
  });

  it("does nothing for a trashed page, so restoring it later does not re-notify", async () => {
    const trashedPage = await seedPage(db.orm, { workspaceId, teamId: await seedTeam(db, { workspaceId, name: "Open3", visibility: "open" }), createdBy: ownerId });
    const h = setupHandler({ editors: [ownerId] });
    const blocks = [mentionBlock("b-trash", memberId)];
    await h.run(trashedPage, blocks);
    expect(h.emitted).toHaveLength(1);

    await db.pool.query(`UPDATE pages SET trashed_at = now() WHERE id = $1`, [trashedPage]);
    await h.run(trashedPage, []);
    const rows = await loadBodyMentionRows(trashedPage);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.removedAt).toBeNull();

    await db.pool.query(`UPDATE pages SET trashed_at = NULL WHERE id = $1`, [trashedPage]);
    await h.run(trashedPage, blocks);
    expect(h.emitted).toHaveLength(1);
  });

  it("does nothing for a missing page", async () => {
    const h = setupHandler({ editors: [ownerId] });
    await h.run("pg_missing_for_handler_test" as PageId, [mentionBlock("b-gone", memberId)]);
    expect(h.emitted).toHaveLength(0);
  });

  it("leaves createdBy null for a mention in an unchanged block that became readable later", async () => {
    const lateTeam = await seedTeam(db, { workspaceId, name: "Late", visibility: "private" });
    await seedTeamMember(db, { workspaceId, teamId: lateTeam, userId: ownerId, role: "owner" });
    const latePage = await seedPage(db.orm, { workspaceId, teamId: lateTeam, createdBy: ownerId });
    const h = setupHandler({ editors: [ownerId] });
    const blocks = [mentionBlock("b-late", memberId)];
    await h.run(latePage, blocks);
    expect(await loadBodyMentionRows(latePage)).toHaveLength(0);

    await seedTeamMember(db, { workspaceId, teamId: lateTeam, userId: memberId, role: "member" });
    await h.run(latePage, blocks, []);
    const rows = await loadBodyMentionRows(latePage);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.createdBy).toBeNull();
    expect(h.emitted).toHaveLength(1);
  });

  it("treats a mention re-added after the 24h cooldown as new and emits", async () => {
    const coolPage = await seedPage(db.orm, { workspaceId, teamId: await seedTeam(db, { workspaceId, name: "Open4", visibility: "open" }), createdBy: ownerId });
    const h = setupHandler({ editors: [ownerId] });
    const blocks = [mentionBlock("b-cool", memberId)];
    await h.run(coolPage, blocks);
    h.setNow(new Date("2026-12-09T11:00:00.000Z"));
    await h.run(coolPage, []);
    expect(h.emitted).toHaveLength(1);

    h.setNow(new Date("2026-12-10T12:00:00.000Z"));
    await h.run(coolPage, blocks);
    expect(h.emitted).toHaveLength(2);
    const rows = await loadBodyMentionRows(coolPage);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ removedAt: null, createdBy: ownerId });
  });

  it("needs no second pooled connection inside the derive transaction (pool of one)", async () => {
    const single = createDb({ databaseUrl: loadEnv().databaseUrl, dbPoolSize: 1 });
    try {
      const handler = createBodyMentionsHandler({
        recentEditors: async () => [],
        mentionHooks: createMentionHooks(),
        now: () => new Date("2026-12-09T10:00:00.000Z"),
        newId,
      });
      await runInTx(single.pool, async (tx) => {
        await handler(tx, { workspaceId, pageId: privatePageId, blocks: [mentionBlock("pool-1", ownerId)] });
      });
      const rows = await loadBodyMentionRows(privatePageId);
      expect(rows.filter((row) => row.sourceKey === "body:pool-1")).toHaveLength(1);
    } finally {
      await single.close();
    }
  });
});
