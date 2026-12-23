import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CollectionId, PageId, PropertyId, RowId, ViewId } from "@tn/core/contracts";
import { richTextFromPlain, textFromValue } from "@tn/core/domain";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createRowService } from "../rows/service.ts";
import { createPagesPort } from "../pages/access.ts";
import { createViewService } from "../views/service.ts";
import { createCollectionService } from "./service.ts";
import { newId } from "../../../ids.ts";
import { searchPages } from "../search/query.ts";
import { createTestCollections, expectErrCode, seedCollectionsWorld, userCtx } from "./test-helpers.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedCollection } from "../../../../test/harness/seed-database.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";

const db = getTestDb();
const t = createTestCollections(db);
const published: string[] = [];
const write = {
  pool: db.pool,
  jobs: { enqueue: async () => undefined, register: async () => undefined, schedule: async () => undefined, start: async () => undefined, stop: async () => undefined },
  bus: { publish: (m: unknown) => void published.push(JSON.stringify(m)), subscribe: () => () => undefined, close: async () => undefined },
  newId,
  afterActivity: [],
};
const deps = { write, db, access: t.access, now: () => FIXED_NOW, newId };
const rows = createRowService(deps);
const views = createViewService({ ...deps, pagesPort: createPagesPort(db) });
const accessChanged: PageId[][] = [];
/** The template ops on the recording bus and hook (`t.service` publishes nowhere). */
const recorded = createCollectionService({
  ...deps,
  pagesPort: createPagesPort(db),
  inlineDbUnclaimedSeconds: 3_600,
  hooks: { emitPagesAccessChanged: async (ids) => void accessChanged.push([...ids]) },
});
/** The events behind the messages published since the last call (the bus carries ids; consumers re-read). */
async function publishedEvents(): Promise<unknown[]> {
  const ids = published.splice(0).map((m) => (JSON.parse(m) as { activityId: string }).activityId);
  const found = await db.pool.query("SELECT event->>'event' AS event FROM activity WHERE id = ANY($1)", [ids]);
  return found.rows.map((r: { event: unknown }) => r.event);
}

let world: Awaited<ReturnType<typeof seedCollectionsWorld>>;
beforeAll(async () => {
  world = await seedCollectionsWorld(db);
});
afterAll(async () => {
  await closeTestDb();
});

const owner = () => userCtx(world.workspaceId, world.ownerId);

async function setup() {
  const bundle = await t.service.create(owner(), { parent: { type: "team", teamId: world.teamId }, inline: false, title: "Tasks" });
  const collectionId = bundle.collection.id;
  const titleId = PropertyId.parse(bundle.properties[0]?.def.id);
  const viewId = ViewId.parse(bundle.views[0]?.config.id);
  const template = await t.service.createTemplate(owner(), { collectionId, title: "Zebrabug" });
  return { collectionId, titleId, viewId, template };
}

const rowIdsOf = async (collectionId: CollectionId) =>
  (await rows.list(owner(), { collectionId, limit: 100 })).rows.map((r) => r.id);

const viewDefault = async (collectionId: CollectionId) =>
  (await t.service.get(owner(), { collectionId })).views[0]?.config.defaultTemplateId;

describe("database templates", () => {
  it("creates, lists, duplicates and deletes; a template is never a row, in the tree or in search", async () => {
    const { collectionId, template } = await setup();
    const ctx = owner();
    const copy = await t.service.duplicateTemplate(ctx, { collectionId, templateId: template.id });
    expect(await t.service.duplicateTemplate(ctx, { collectionId, templateId: template.id })).toEqual(copy);
    expect(copy.title).toBe("Zebrabug (copy)");
    const listed = await t.service.listTemplates(owner(), { collectionId });
    expect(listed.templates.map((x) => x.id)).toEqual([template.id, copy.id]);

    expect(await rowIdsOf(collectionId)).toEqual([]);
    const tree = await t.pages.getTree(owner(), undefined);
    expect(JSON.stringify(tree)).not.toContain(template.id);
    const found = await searchPages(db, { workspaceId: world.workspaceId, teamIds: [world.teamId], q: "Zebrabug", titleOnly: false, kind: "all", scope: "live", sort: "relevance", limit: 20, offset: 0 });
    expect(found.hits).toEqual([]);
    const page = await t.pages.get(owner(), { pageId: template.id });
    expect(page.page).toMatchObject({ parentType: "collection", isTemplate: true, collectionId });

    await t.service.deleteTemplate(owner(), { collectionId, templateId: copy.id });
    expect((await t.service.listTemplates(owner(), { collectionId })).templates).toHaveLength(1);
    await expectErrCode(() => t.service.deleteTemplate(owner(), { collectionId, templateId: copy.id }), "NOT_FOUND");
  });

  it("patching a template's values emits templates_changed, and createRow copies values, icon and body", async () => {
    const { collectionId, titleId, template } = await setup();
    await t.pages.patch(owner(), { pageId: template.id, icon: "B" });
    published.length = 0;
    await rows.patch(owner(), { rowId: RowId.parse(template.id), props: { [titleId]: richTextFromPlain("Bug report") } });
    const activity = await db.pool.query("SELECT verb, event->>'event' AS event FROM activity WHERE target_id = $1 AND verb = 'template.update'", [template.id]);
    expect(activity.rows).toEqual([{ verb: "template.update", event: "collection.templates_changed" }]);
    expect(published.length).toBe(1);
    await expectErrCode(() => rows.patch(owner(), { rowId: RowId.parse(template.id), move: { afterRowId: null, beforeRowId: null } }), "INVALID_PARENT");
    // The template's own values are readable by id only.
    expect((await rows.list(owner(), { collectionId, ids: [RowId.parse(template.id)], limit: 1 })).rows).toHaveLength(1);

    await db.pool.query("UPDATE page_docs SET preview = NULL, body_text = 'steps to reproduce' WHERE page_id = $1", [template.id]);
    const { row } = await rows.create(owner(), { collectionId, templateId: template.id });
    expect(textFromValue(row.props[titleId] ?? [])).toBe(row.title);
    expect(row.title).toBe("Bug report");
    const docs = await db.pool.query("SELECT page_id, ydoc FROM page_docs WHERE page_id = ANY($1)", [[template.id, row.id]]);
    expect(docs.rows).toHaveLength(2);
    expect(docs.rows[0]?.ydoc.equals(docs.rows[1]?.ydoc)).toBe(true);
    const copied = await db.pool.query("SELECT icon, parent_type FROM pages WHERE id = $1", [row.id]);
    expect(copied.rows[0]).toEqual({ icon: "B", parent_type: "collection" });
    await expectErrCode(() => rows.create(owner(), { collectionId, templateId: PageId.parse(row.id) }), "NOT_FOUND");
  });

  it("createRow from a template: the template's status beats the status default, which fills the rest", async () => {
    const statusId = PropertyId.parse(newId());
    const seeded = await runInTx(db.pool, async (tx) => seedCollection(scoped(tx, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId, properties: [{ id: statusId, name: "Status", type: "status" }] }));
    const { collection: collectionId, titleId } = seeded;
    const template = await t.service.createTemplate(owner(), { collectionId, title: "Video" });
    const status = (await t.service.get(owner(), { collectionId })).properties.map((p) => p.def).find((d) => d.type === "status");
    if (status?.type !== "status") throw new Error("no status property");
    const { options, defaultOptionId } = status.config as { options: { id: string }[]; defaultOptionId: string };
    const other = options.map((o) => o.id).find((id) => id !== defaultOptionId);
    const create = async (props = {}) => (await rows.create(owner(), { collectionId, templateId: template.id, props })).row.props[statusId];

    expect(await create({ [titleId]: richTextFromPlain("No status on the template") })).toBe(defaultOptionId);
    await rows.patch(owner(), { rowId: RowId.parse(template.id), props: { [statusId]: other } });
    expect(await create()).toBe(other);
    expect(await create({ [statusId]: defaultOptionId })).toBe(defaultOptionId);
  });

  it("sets the default for one view or all views; deleting the template clears it", async () => {
    const { collectionId, viewId, template } = await setup();
    await t.service.setDefaultTemplate(owner(), { collectionId, templateId: template.id, scope: "view", viewId });
    expect(await viewDefault(collectionId)).toBe(template.id);
    expect((await t.service.listTemplates(owner(), { collectionId })).defaultTemplateId).toBeNull();

    const all = await t.service.setDefaultTemplate(owner(), { collectionId, templateId: template.id, scope: "all" });
    expect(all.defaultTemplateId).toBe(template.id);
    expect(await viewDefault(collectionId)).toBeUndefined();
    // A later view write keeps the key.
    const view = (await t.service.get(owner(), { collectionId })).views[0];
    if (view === undefined) throw new Error("no view");
    await views.update(owner(), { id: viewId, config: { ...view.config, defaultTemplateId: null }, ifMatch: view.version });
    expect(await viewDefault(collectionId)).toBeNull();

    await t.service.deleteTemplate(owner(), { collectionId, templateId: template.id });
    expect((await t.service.listTemplates(owner(), { collectionId })).defaultTemplateId).toBeNull();
  });

  it("publishes one event per write, none on replay, and reports a deleted template to the access hook", async () => {
    const { collectionId, viewId, template } = await setup();
    published.length = 0;
    const once = async <T>(event: string, run: (ctx: ReturnType<typeof owner>) => Promise<T>): Promise<T> => {
      const ctx = owner();
      const result = await run(ctx);
      expect(await publishedEvents()).toEqual([event]);
      expect(await run(ctx)).toEqual(result);
      expect(await publishedEvents()).toEqual([]);
      return result;
    };
    const changed = "collection.templates_changed";
    await once(changed, (ctx) => recorded.createTemplate(ctx, { collectionId }));
    const copy = await once(changed, (ctx) => recorded.duplicateTemplate(ctx, { collectionId, templateId: template.id }));
    await once("view.updated", (ctx) => recorded.setDefaultTemplate(ctx, { collectionId, templateId: copy.id, scope: "view", viewId }));
    await once(changed, (ctx) => recorded.setDefaultTemplate(ctx, { collectionId, templateId: copy.id, scope: "all" }));
    accessChanged.length = 0;
    await once(changed, (ctx) => recorded.deleteTemplate(ctx, { collectionId, templateId: copy.id }));
    expect(accessChanged[0]).toEqual([copy.id]);
  });

  it("a replayed createRow from a template clones the body once", async () => {
    const { collectionId, template } = await setup();
    const ctx = owner();
    const first = await rows.create(ctx, { collectionId, templateId: template.id });
    const body = () => db.pool.query("SELECT ydoc, updated_at FROM page_docs WHERE page_id = $1", [first.row.id]);
    const before = (await body()).rows;
    expect((await rows.create(ctx, { collectionId, templateId: template.id })).row.id).toBe(first.row.id);
    expect(await rowIdsOf(collectionId)).toEqual([first.row.id]);
    expect((await body()).rows).toEqual(before);
  });

  it("the all-views default leaves a linked view on another page alone", async () => {
    const { collectionId, template } = await setup();
    const host = await t.pages.create(owner(), { teamId: world.teamId, parentPageId: null, afterId: null });
    const { view } = await views.create(owner(), { collectionId, name: "Linked", type: "table", hostPageId: host.page.id });
    const config = { ...view.config, defaultTemplateId: null };
    const own = await views.update(owner(), { id: view.config.id, config, ifMatch: view.version });
    await t.service.setDefaultTemplate(owner(), { collectionId, templateId: template.id, scope: "all" });
    const stored = await db.pool.query("SELECT version, config FROM views WHERE id = $1", [view.config.id]);
    expect(stored.rows[0]?.version).toBe(own.view.version);
    expect(stored.rows[0]?.config).toMatchObject({ defaultTemplateId: null });
  });

  it("database duplicate, trash and restore carry templates; template page routes are refused", async () => {
    const { collectionId, template } = await setup();
    await t.service.setDefaultTemplate(owner(), { collectionId, templateId: template.id, scope: "all" });
    await expectErrCode(() => t.pages.trash(owner(), { pageId: template.id }), "INVALID_PARENT");
    await expectErrCode(() => t.pages.duplicate(owner(), { pageId: template.id }), "INVALID_PARENT");
    await expectErrCode(() => t.pages.move(owner(), { pageId: template.id, teamId: world.teamId, parentPageId: null, afterId: null }), "INVALID_PARENT");

    const dup = await t.service.duplicate(owner(), { collectionId });
    const copied = await t.service.listTemplates(owner(), { collectionId: dup.collection.id });
    expect(copied.templates.map((x) => x.title)).toEqual(["Zebrabug"]);
    expect(copied.defaultTemplateId).toBe(copied.templates[0]?.id);
    expect(await rowIdsOf(dup.collection.id)).toEqual([]);

    const dbPage = PageId.parse(collectionId);
    await t.pages.trash(owner(), { pageId: dbPage });
    const trash = await t.pages.listTrash(owner(), {});
    expect(trash.items.map((i) => i.id)).not.toContain(template.id);
    const trashed = await db.pool.query("SELECT trashed_at FROM pages WHERE id = $1", [template.id]);
    expect(trashed.rows[0]?.["trashed_at"]).not.toBeNull();
    await t.pages.restore(owner(), { pageId: dbPage });
    expect((await t.service.listTemplates(owner(), { collectionId })).templates).toHaveLength(1);
  });

  it("is refused for a database the user cannot see, and to another workspace's user", async () => {
    const hidden = await t.service.create(owner(), { parent: { type: "team", teamId: world.privateTeamId }, inline: false });
    const collectionId = hidden.collection.id;
    const outsider = userCtx(world.workspaceId, world.memberId);
    await expectErrCode(() => t.service.createTemplate(outsider, { collectionId }), "NOT_FOUND");
    await expectErrCode(() => t.service.listTemplates(outsider, { collectionId }), "NOT_FOUND");
    const stranger = userCtx(world.workspaceId, world.otherOwnerId);
    await expectErrCode(() => t.service.createTemplate(stranger, { collectionId }), "NOT_FOUND");
  });
});
