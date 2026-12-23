import { afterAll, describe, expect, it } from "vitest";
import { FileId, PageId, PropertyId, RowId, type FilesValue } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { files } from "../../files/tables.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { createDeriveBlocksHandler } from "../docs/derive/derive-blocks.ts";
import { createTestRows } from "./test-helpers.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

async function seed() {
  const w = await seedWorkspace(db);
  const propertyId = PropertyId.parse(newId());
  const { collectionId, rowId, otherId } = await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, w.workspaceId);
    const { collection } = await seedCollection(s, { teamId: w.teamId, createdBy: w.userId, properties: [{ id: propertyId, name: "Files", type: "files", config: {} }] });
    const [first, second] = await seedRows(s, collection, 2);
    return { collectionId: collection, rowId: RowId.parse(first), otherId: RowId.parse(second) };
  });
  const upload = async (pageId: RowId): Promise<FileId> => {
    const id = FileId.parse(newId());
    await db.orm.insert(files).values({ id, workspaceId: w.workspaceId, pageId, name: "a.png", mime: "image/png", size: 1, uploadKey: `u/${id}`, status: "ready", uploadedBy: w.userId });
    return id;
  };
  const ctx = () => userCtx({ workspaceId: w.workspaceId, userId: w.userId, clientMutationId: newId() });
  return { w, propertyId, collectionId, rowId, otherId, upload, ctx };
}

const item = (fileId: FileId): FilesValue[number] => ({ kind: "file", fileId, name: "a.png" });

describe("files property values", () => {
  it("accepts a file of the row's page and links, and enqueues the reference derive", async () => {
    const s = await seed();
    const rows = createTestRows(db);
    const value: FilesValue = [item(await s.upload(s.rowId)), { kind: "link", url: "https://example.com/x.pdf", name: "x.pdf" }];
    const res = await rows.service.patch(s.ctx(), { rowId: s.rowId, props: { [s.propertyId]: value } });
    expect(res.row.props[s.propertyId]).toEqual(value);
    expect(rows.jobs.map((j) => j.name)).toContain("derive-blocks");
  });

  it("refuses another page's file unless the row already names it", async () => {
    const s = await seed();
    const rows = createTestRows(db);
    const foreign = item(await s.upload(s.otherId));
    await expect(rows.service.patch(s.ctx(), { rowId: s.rowId, props: { [s.propertyId]: [foreign] } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(rows.service.create(s.ctx(), { collectionId: s.collectionId, props: { [s.propertyId]: [foreign] } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("lets a copy of a row restore a removed file while the source still names it", async () => {
    const s = await seed();
    const rows = createTestRows(db);
    const value: FilesValue = [item(await s.upload(s.otherId))];
    const set = (rowId: RowId, next: FilesValue) => rows.service.patch(s.ctx(), { rowId, props: { [s.propertyId]: next } });
    await set(s.otherId, value);
    await expect(set(s.rowId, value)).resolves.toBeDefined();
    await set(s.rowId, []);
    await expect(set(s.rowId, value)).resolves.toBeDefined();
  });

  it("keeps the source's last-edited instant on an importer write", async () => {
    const s = await seed();
    const rows = createTestRows(db);
    const importUpdatedAt = new Date("2020-01-02T03:04:05.000Z");
    const res = await rows.service.patch(s.ctx(), { rowId: s.rowId, props: { [s.propertyId]: [] }, importUpdatedAt });
    expect(res.row.updatedAt).toBe(importUpdatedAt.toISOString());
  });

  it("derive keeps the files of a row without a body referenced, and drops removed ones", async () => {
    const s = await seed();
    const rows = createTestRows(db);
    const fileId = await s.upload(s.rowId);
    const refs: FileId[][] = [];
    const derive = createDeriveBlocksHandler({ db, files: { setPageRefs: async (_tx, input) => void refs.push([...input.fileIds]) }, now: () => FIXED_NOW });
    const run = () => derive({ v: 1, workspaceId: s.w.workspaceId, pageId: PageId.parse(s.rowId) });
    await rows.service.patch(s.ctx(), { rowId: s.rowId, props: { [s.propertyId]: [item(fileId)] } });
    await run();
    await rows.service.patch(s.ctx(), { rowId: s.rowId, props: { [s.propertyId]: [] } });
    await run();
    expect(refs).toEqual([[fileId], []]);
  });
});
