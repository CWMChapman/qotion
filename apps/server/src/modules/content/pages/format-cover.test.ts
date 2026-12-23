import { FileId, type PageCover, type PageId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { createTestFiles } from "../../files/test-helpers.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { createDeriveBlocksHandler } from "../docs/derive/derive-blocks.ts";
import { createTestPages, seedPagesWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestPages(db);
const enqueued: Array<{ name: string; payload: unknown }> = [];
t.write.jobs.enqueue = async (_tx, name, payload) => {
  enqueued.push({ name, payload });
};
const { service } = t;

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let world: World;

beforeAll(async () => {
  world = await seedPagesWorld(db);
});

afterAll(async () => {
  await closeTestDb();
});

const asOwner = (clientMutationId?: string) =>
  userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });
const asMember = () => userCtx({ userId: world.memberId, workspaceId: world.workspaceId });

async function createPage(teamId = world.teamId): Promise<PageId> {
  const { page } = await service.create(asOwner(), { teamId, parentPageId: null, afterId: null, title: "P" });
  return page.id;
}

async function insertFile(pageId: PageId, o: { workspaceId?: string; mime?: string; status?: string } = {}): Promise<FileId> {
  const id = FileId.parse(newId());
  await db.pool.query(
    `INSERT INTO files (id, workspace_id, page_id, name, mime, size, upload_key, status, uploaded_by) VALUES ($1, $2, $3, 'a.png', $4, 1, 'k', $5, $6)`,
    [id, o.workspaceId ?? world.workspaceId, pageId, o.mime ?? "image/png", o.status ?? "ready", world.ownerId],
  );
  return id;
}

const fileCover = (fileId: FileId): PageCover => ({ v: 1, kind: "file", fileId });
const gallery: PageCover = { v: 1, kind: "gallery", id: "gradient-1" };

describe("page format and cover", () => {
  it("writes the three fields with a version bump, activity, an event after commit, and replays once", async () => {
    const pageId = await createPage();
    const before = t.messages.length;
    const input = { pageId, fullWidth: true, smallText: true, cover: gallery };
    const first = await service.patch(asOwner("mutation-format-1"), input);
    expect(first.page).toMatchObject({ fullWidth: true, smallText: true, cover: gallery, version: 2 });
    const second = await service.patch(asOwner("mutation-format-1"), input);
    expect(second.page.version).toBe(2);
    expect(t.messages.slice(before)).toHaveLength(1);
    const act = (await db.pool.query(`SELECT verb, event FROM activity WHERE target_id = $1 AND verb = 'page.updated'`, [pageId])).rows;
    expect(act).toHaveLength(1);
    expect(act[0].event.changed).toEqual({ fullWidth: true, smallText: true, cover: gallery });

    const removed = await service.patch(asOwner(), { pageId, cover: null });
    expect(removed.page).toMatchObject({ cover: null, fullWidth: true });
  });

  it("a page defaults to no format and no cover", async () => {
    const { page } = await service.get(asOwner(), { pageId: await createPage() });
    expect(page).toMatchObject({ fullWidth: false, smallText: false, cover: null });
    expect(page.isTemplate).toBeUndefined();
  });

  it("denies a read-only agent and a non-member of a private team, and refuses a trashed page", async () => {
    const pageId = await createPage();
    const agent = { ...asOwner(), actor: { kind: "agent" as const, userId: world.ownerId, clientId: "c", scope: "read" as const } };
    await expect(service.patch(agent, { pageId, fullWidth: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const secret = await createPage(world.privateTeamId);
    await expect(service.patch(asMember(), { pageId: secret, cover: gallery })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await service.trash(asOwner(), { pageId });
    await expect(service.patch(asOwner(), { pageId, smallText: true })).rejects.toMatchObject({ code: "PAGE_TRASHED" });
  });

  it("accepts only an image uploaded to the page as a file cover, and an https link", async () => {
    const pageId = await createPage();
    const other = await seedPagesWorld(db);
    const secret = await createPage(world.privateTeamId);
    const bad = [
      FileId.parse(newId()),
      await insertFile(pageId, { workspaceId: other.workspaceId }),
      await insertFile(pageId, { mime: "application/pdf" }),
      await insertFile(pageId, { status: "pending" }),
    ];
    for (const fileId of bad) {
      await expect(service.patch(asOwner(), { pageId, cover: fileCover(fileId) })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    }
    const hidden = await insertFile(secret);
    // The owner can read both teams, but the page's other readers cannot read a file of the private one.
    for (const ctx of [asMember(), asOwner()]) {
      await expect(service.patch(ctx, { pageId, cover: fileCover(hidden) })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    }
    await expect(service.patch(asOwner(), { pageId, cover: { v: 1, kind: "link", url: "http://example.com/a.png" } })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
  });

  it("keeps the cover file referenced after a derive run, and releases it when the cover goes", async () => {
    const pageId = await createPage();
    const fileId = await insertFile(pageId);
    const files = await createTestFiles(db);
    const derive = createDeriveBlocksHandler({ db, files: files.service, now: () => FIXED_NOW });
    const refs = async () => (await db.pool.query(`SELECT file_id FROM file_refs WHERE page_id = $1`, [pageId])).rows.map((r) => r.file_id);

    enqueued.length = 0;
    await service.patch(asOwner(), { pageId, cover: fileCover(fileId) });
    expect(enqueued).toEqual([{ name: "derive-blocks", payload: { v: 1, workspaceId: world.workspaceId, pageId } }]);
    await derive({ v: 1, workspaceId: world.workspaceId, pageId });
    expect(await refs()).toEqual([fileId]);

    await service.patch(asOwner(), { pageId, cover: null });
    await derive({ v: 1, workspaceId: world.workspaceId, pageId });
    expect(await refs()).toEqual([]);
    await files.close();
  });

  it("duplicate carries format and cover", async () => {
    const pageId = await createPage();
    await service.patch(asOwner(), { pageId, fullWidth: true, smallText: true, cover: gallery });
    const { page } = await service.duplicate(asOwner(), { pageId });
    expect(page).toMatchObject({ fullWidth: true, smallText: true, cover: gallery });
  });

  it("a duplicate can reposition the file cover it got from its source", async () => {
    const pageId = await createPage();
    const fileId = await insertFile(pageId);
    await service.patch(asOwner(), { pageId, cover: fileCover(fileId) });
    const { page } = await service.duplicate(asOwner(), { pageId });
    const moved: PageCover = { v: 1, kind: "file", fileId, positionY: 20 };
    await expect(service.patch(asOwner(), { pageId: page.id, cover: moved })).resolves.toMatchObject({ page: { cover: moved } });
  });

  it("a template page reads as a collection page with isTemplate and stays out of the tree", async () => {
    const dbPage = await createPage();
    await db.pool.query(`INSERT INTO collections (workspace_id, id, created_by) VALUES ($1, $2, $3)`, [world.workspaceId, dbPage, world.ownerId]);
    const templateId = await createPage();
    await db.pool.query(`UPDATE pages SET parent_type = 'template', collection_id = $2 WHERE id = $1`, [templateId, dbPage]);
    const { page } = await service.get(asOwner(), { pageId: templateId });
    expect(page).toMatchObject({ parentType: "collection", isTemplate: true });
    const tree = await service.getTree(asOwner(), undefined);
    expect(tree.pages.map((p) => p.id)).not.toContain(templateId);
  });
});
