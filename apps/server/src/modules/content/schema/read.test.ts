import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId, TeamId, UserId, ViewId, WorkspaceId } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { loadCollectionSchema, toQueryRow, toQuerySchema, toRow } from "./read.ts";
import { collectionProperties, views } from "./tables.ts";

const db = getTestDb();

let workspaceId: WorkspaceId;
let otherWorkspaceId: WorkspaceId;
let teamId: TeamId;
let otherTeamId: TeamId;
let userId: UserId;

beforeAll(async () => {
  const ws1 = await seedWorkspace(db);
  const ws2 = await seedWorkspace(db);
  userId = ws1.userId;
  workspaceId = ws1.workspaceId;
  otherWorkspaceId = ws2.workspaceId;
  teamId = ws1.teamId;
  otherTeamId = ws2.teamId;
});

afterAll(async () => {
  await closeTestDb();
});

describe("schema/read", () => {
  it("a row last stamped by a system job still reads, with its creator as the editor", () => {
    const at = new Date();
    const row = toRow(
      { id: randomUUID(), collectionId: randomUUID(), title: "", properties: {}, position: "a0", version: 1, createdAt: at, createdBy: userId, updatedAt: at, updatedBy: "system" },
      { id: randomUUID() as never, properties: [], titlePropertyId: null },
    );
    expect(row.updatedBy).toBe(userId);
    expect(row.lastEditedBy).toBe(userId);
  });

  it("loads live properties only, returns correct teamId, and returns null for foreign workspace", async () => {
    const s = scopedRead(db.orm, workspaceId);
    const seeded = await seedCollection(s, {
      teamId,
      title: "Tasks",
      properties: [{ name: "Notes", type: "text" }, { name: "Old", type: "text" }],
      createdBy: userId,
    });
    const softDeletedId = seeded.propertyIds[2];
    expect(softDeletedId).toBeDefined();
    await db.orm
      .update(collectionProperties)
      .set({ deletedAt: new Date() })
      .where(and(eq(collectionProperties.workspaceId, workspaceId), eq(collectionProperties.id, softDeletedId!)));

    const loaded = await loadCollectionSchema(s, seeded.collection);
    expect(loaded).not.toBeNull();
    expect(loaded?.teamId).toBe(teamId);
    expect(loaded?.properties).toHaveLength(2);
    expect(loaded?.properties.map((p) => p.id)).toEqual([seeded.titleId, seeded.propertyIds[1]]);
    expect(toQuerySchema(loaded!).size).toBe(2);

    const foreign = await loadCollectionSchema(scopedRead(db.orm, otherWorkspaceId), seeded.collection);
    expect(foreign).toBeNull();
  });

  it("toRow repairs title mismatch from pages.title and drops formula keys", async () => {
    const s = scopedRead(db.orm, workspaceId);
    const seeded = await seedCollection(s, {
      teamId,
      properties: [
        { name: "Calc", type: "formula", config: { formulaVersion: 1, expression: "1 + 1" } },
      ],
      createdBy: userId,
    });
    const formulaId = seeded.propertyIds[1]!;
    const [rowId] = await seedRows(s, seeded.collection, [
      { [seeded.titleId]: [{ text: "Old title" }], [formulaId]: 2 },
    ]);
    await db.orm
      .update(pages)
      .set({ title: "Renamed via pages" })
      .where(and(eq(pages.workspaceId, workspaceId), eq(pages.id, rowId!)));

    const loaded = await loadCollectionSchema(s, seeded.collection);
    const [rawRow] = await db.orm
      .select()
      .from(pages)
      .where(and(eq(pages.workspaceId, workspaceId), eq(pages.id, rowId!)));
    const row = toRow(rawRow!, loaded!);
    expect(row.title).toBe("Renamed via pages");
    expect(row.props[seeded.titleId]).toEqual([{ text: "Renamed via pages" }]);
    expect(row.props[formulaId]).toBeUndefined();
    const qRow = toQueryRow(row);
    expect(qRow.id).toBe(row.id);
    expect(qRow.props[seeded.titleId]).toEqual([{ text: "Renamed via pages" }]);
  });

  it("toRow drops computed keys and maps last edit and preview, falling back to updatedAt", async () => {
    const s = scopedRead(db.orm, workspaceId);
    const seeded = await seedCollection(s, {
      teamId,
      properties: [{ name: "Edited", type: "last_edited_time" }],
      createdBy: userId,
    });
    const computedId = seeded.propertyIds[1]!;
    const [rowId] = await seedRows(s, seeded.collection, [{ [computedId]: [{ text: "left over" }] }]);
    const loaded = await loadCollectionSchema(s, seeded.collection);
    expect(loaded?.descriptionHidden).toBe(false);
    const [rawRow] = await db.orm
      .select()
      .from(pages)
      .where(and(eq(pages.workspaceId, workspaceId), eq(pages.id, rowId!)));

    const plain = toRow(rawRow!, loaded!);
    expect(plain.props[computedId]).toBeUndefined();
    expect(plain.lastEditedAt).toBe(plain.updatedAt);
    expect(plain.lastEditedBy).toBe(plain.updatedBy);
    expect(plain).not.toHaveProperty("preview");

    const editor = UserId.parse(randomUUID());
    const at = new Date("2030-01-01T00:00:00.000Z");
    const preview = { v: 1, kind: "text", lines: [{ type: "text", text: "Hello" }] };
    const edited = toRow({ ...rawRow!, lastEditedAt: at, lastEditedBy: editor, preview }, loaded!);
    expect(edited).toMatchObject({ lastEditedAt: at.toISOString(), lastEditedBy: editor, preview });
    expect(toQueryRow(edited)).toMatchObject({
      createdBy: edited.createdBy,
      lastEditedTime: at.toISOString(),
      lastEditedBy: editor,
    });
    expect(toRow({ ...rawRow!, preview: { v: 2 } }, loaded!)).not.toHaveProperty("preview");
  });

  it("enforces composite workspace FK on views and collection CHECK on pages", async () => {
    const s = scopedRead(db.orm, workspaceId);
    const seeded = await seedCollection(s, { teamId, createdBy: userId });

    // Views row in otherWorkspaceId pointing to collection in workspaceId must fail composite FK.
    const viewId = ViewId.parse(randomUUID());
    await expect(
      db.orm.insert(views).values({
        workspaceId: otherWorkspaceId,
        id: viewId,
        collectionId: seeded.collection,
        hostPageId: null,
        config: { v: 1, id: viewId, name: "V", type: "table", visible: [seeded.titleId], widths: {}, sorts: [], quickFilters: [] },
        position: "a0",
        createdBy: userId,
      }),
    ).rejects.toThrow();

    // Pages row with parent_type = 'collection' and null collection_id must fail CHECK.
    await expect(
      db.orm.insert(pages).values({
        id: PageId.parse(randomUUID()),
        workspaceId: otherWorkspaceId,
        teamId: otherTeamId,
        parentType: "collection",
        parentPageId: null,
        collectionId: null,
        title: "Bad row",
        position: "a0",
        createdBy: userId,
        updatedBy: userId,
      }),
    ).rejects.toThrow();
  });
});
