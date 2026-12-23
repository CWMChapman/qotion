import { DOC_SCHEMA_VERSION, type CollectionId, type PageCover, type PageId, type TeamId, type UserId } from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";
import { seedDocState } from "../docs/seed.ts";
import { pageDocs } from "../docs/tables.ts";
import { getPage, type PageRow } from "../pages/repo.ts";
import { pages } from "../pages/tables.ts";
import { collectionProperties, collections, views } from "../schema/tables.ts";
import type { BuiltDatabase, BuiltPage } from "./build.ts";

// Inserts a built template. Everything is new, so nothing is locked or read back row by row: bulk inserts
// keep the workspace's tree lock short.

export type Placement = { teamId: TeamId; parentType: "team" | "page"; parentPageId: PageId | null; position: string };
/** Body states by page id, encoded before the transaction; a page without one gets the blank seed. */
export type Bodies = ReadonlyMap<PageId, Uint8Array>;
type InsertOptions = { placement: Placement; bodies: Bodies; userId: UserId; at: Date };

type NewPageValues = {
  id: PageId;
  parentType: "team" | "page" | "collection";
  parentPageId: PageId | null;
  collectionId: CollectionId | null;
  title: string;
  icon: string | null;
  cover: PageCover | null;
  properties: Record<string, unknown>;
  position: string;
};

const FULL = { cover: null, collectionId: null, properties: {} };

const databasePage = (db: BuiltDatabase, parentPageId: PageId): NewPageValues =>
  ({ ...FULL, id: db.pageId, parentType: "page", parentPageId, title: db.title, icon: db.icon, position: db.position });

const rowPages = (db: BuiltDatabase): NewPageValues[] =>
  db.rows.map((row) => ({ ...row, cover: null, parentType: "collection", parentPageId: null, collectionId: db.id }));

/** The page, then its subpages and the pages its databases are, parents first. */
function pageValues(page: BuiltPage, place: Pick<Placement, "parentType" | "parentPageId" | "position">): NewPageValues[] {
  const { id, title, icon, cover } = page;
  return [
    { ...FULL, id, title, icon, cover, parentType: place.parentType, parentPageId: place.parentPageId, position: place.position },
    ...page.children.flatMap((child) => pageValues(child, { parentType: "page", parentPageId: id, position: child.position })),
    ...page.databases.map((db) => databasePage(db, id)),
  ];
}

/** The databases of the page and of every page under it. */
export const databasesOf = (page: BuiltPage): BuiltDatabase[] => [...page.databases, ...page.children.flatMap(databasesOf)];

async function insertPages(s: Scoped, values: readonly NewPageValues[], o: InsertOptions): Promise<void> {
  if (values.length === 0) return;
  const stamp = { createdBy: o.userId, updatedBy: o.userId, createdAt: o.at, updatedAt: o.at };
  await s.tx.orm.insert(pages).values(
    values.map(({ id, parentType, parentPageId, collectionId, title, icon, cover, properties, position }) => ({
      id, parentType, parentPageId, collectionId, title, icon, cover, properties, position,
      workspaceId: s.workspaceId, teamId: o.placement.teamId, propVersions: {}, ...stamp,
    })),
  );
  await s.tx.orm.insert(pageDocs).values(
    values.map(({ id }) => {
      const body = o.bodies.get(id);
      return { pageId: id, workspaceId: s.workspaceId, ydoc: body === undefined ? seedDocState() : Buffer.from(body), schemaVersion: DOC_SCHEMA_VERSION, updatedAt: o.at };
    }),
  );
}

async function insertDatabases(s: Scoped, databases: readonly BuiltDatabase[], { userId, at }: InsertOptions): Promise<void> {
  if (databases.length === 0) return;
  const { workspaceId } = s;
  const stamp = { createdBy: userId, createdAt: at, updatedAt: at };
  await s.tx.orm.insert(collections).values(
    // Not orphaned: the body that shows it is written in the same transaction (as page duplication does).
    databases.map((db) => ({ workspaceId, id: db.id, isInline: true, description: db.description, orphanedAt: null, ...stamp })),
  );
  await s.tx.orm.insert(collectionProperties).values(
    databases.flatMap((db) => db.properties.map(({ def, position }) => ({ workspaceId, id: def.id, collectionId: db.id, def, position }))),
  );
  await s.tx.orm.insert(views).values(
    databases.flatMap((db) => db.views.map(({ config, position }) => ({ workspaceId, id: config.id, collectionId: db.id, hostPageId: null, config, position, ...stamp }))),
  );
}

/** Inserts one copy under `placement` and returns its root page. */
export async function insertBuilt(s: Scoped, root: BuiltPage, o: InsertOptions): Promise<PageRow> {
  const databases = databasesOf(root);
  // A collection's id is its page's, and a row points at its collection: hence three steps.
  await insertPages(s, pageValues(root, o.placement), o);
  await insertDatabases(s, databases, o);
  await insertPages(s, databases.flatMap(rowPages), o);
  const page = await getPage(s, root.id);
  if (page === null) throw new Error("insertBuilt: the root page was not inserted");
  return page;
}
