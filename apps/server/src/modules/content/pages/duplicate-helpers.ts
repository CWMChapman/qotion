import { and, asc, eq } from "drizzle-orm";
import {
  CollectionId,
  DERIVE_ROW_SEARCH_MAX_ROWS,
  DeriveBlocksPayload,
  DeriveRowSearchV1,
  PageId,
  PropertyId,
  RowId,
  TITLE_MAX,
  ViewConfig,
  ViewId,
} from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import { views } from "../schema/tables.ts";
import type { LinkedViewMap } from "./duplicate-doc.ts";
import { toRow, type PageRow } from "./repo.ts";
import { pages } from "./tables.ts";
import type { RelationGrants } from "../rows/row-relations.ts";

export const DUPLICATE_MAX_PAGES = 200;
const COPY_SUFFIX = " (copy)";

export type DuplicateCtx = {
  actorUserId: string;
  at: Date;
  newId: () => string;
  jobs: Pick<Jobs, "enqueue">;
  /** What the actor may do on a copied row's relation targets, read before the transaction. */
  relationGrants?: RelationGrants;
};

export type DuplicateState = {
  copiedIds: PageId[];
};

export function copyTitle(title: string): string {
  if (title.length + COPY_SUFFIX.length <= TITLE_MAX) return `${title}${COPY_SUFFIX}`;
  return `${title.slice(0, TITLE_MAX - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
}

export function trackPage(state: DuplicateState, id: PageId): void {
  state.copiedIds.push(id);
  if (state.copiedIds.length > DUPLICATE_MAX_PAGES) {
    throw new AppError("SUBTREE_TOO_LARGE", `Cannot duplicate more than ${DUPLICATE_MAX_PAGES} pages at once`);
  }
}

export async function enqueueDeriveBlocks(s: Scoped, jobs: DuplicateCtx["jobs"], pageId: PageId): Promise<void> {
  await jobs.enqueue(
    s.tx,
    "derive-blocks",
    DeriveBlocksPayload.parse({ v: 1, workspaceId: s.workspaceId, pageId }),
    { singletonKey: pageId },
  );
}

export async function enqueueDeriveRowSearch(
  s: Scoped,
  o: { jobs: DuplicateCtx["jobs"]; collectionId: CollectionId; rowIds: readonly RowId[] },
): Promise<void> {
  for (let i = 0; i < o.rowIds.length; i += DERIVE_ROW_SEARCH_MAX_ROWS) {
    const chunk = o.rowIds.slice(i, i + DERIVE_ROW_SEARCH_MAX_ROWS);
    await o.jobs.enqueue(
      s.tx,
      "derive-row-search",
      DeriveRowSearchV1.parse({ v: 1, workspaceId: s.workspaceId, collectionId: o.collectionId, rowIds: chunk }),
    );
  }
}

export async function insertDuplicatedPageRow(
  s: Scoped,
  o: {
    id: PageId;
    source: PageRow;
    parentType: "team" | "page" | "collection" | "template";
    parentPageId: PageId | null;
    collectionId: CollectionId | null;
    title: string;
    position: string;
    properties?: unknown;
    actorUserId: string;
    at: Date;
  },
): Promise<PageRow> {
  const [inserted] = await s.tx.orm
    .insert(pages)
    .values({
      id: o.id,
      workspaceId: s.workspaceId,
      teamId: o.source.teamId,
      parentType: o.parentType,
      parentPageId: o.parentPageId,
      collectionId: o.collectionId,
      title: o.title,
      icon: o.source.icon,
      fullWidth: o.source.fullWidth,
      smallText: o.source.smallText,
      cover: o.source.cover,
      properties: o.properties ?? {},
      propVersions: {},
      position: o.position,
      createdBy: o.actorUserId,
      updatedBy: o.actorUserId,
      createdAt: o.at,
      updatedAt: o.at,
    })
    .returning();
  if (inserted === undefined) throw new Error("insertDuplicatedPageRow: no row returned");
  return toRow(inserted);
}

export function remapRowProperties(raw: unknown, propIdMap: ReadonlyMap<PropertyId, PropertyId>): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const parsed = PropertyId.safeParse(k);
    const key = parsed.success ? (propIdMap.get(parsed.data) ?? parsed.data) : k;
    out[key] = v;
  }
  return out;
}

export async function duplicateLinkedViews(
  s: Scoped,
  o: { ctx: DuplicateCtx; sourcePageId: PageId; targetPageId: PageId },
): Promise<LinkedViewMap> {
  const { ctx } = o;
  const linkedRows = await s.tx.orm
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.hostPageId, o.sourcePageId)))
    .orderBy(asc(views.position), asc(views.id));

  const map = new Map<ViewId, ViewId>();
  for (const v of linkedRows) {
    const newId = ViewId.parse(ctx.newId());
    const cfg = ViewConfig.parse(v.config);
    await s.tx.orm.insert(views).values({
      workspaceId: s.workspaceId,
      id: newId,
      collectionId: v.collectionId,
      hostPageId: o.targetPageId,
      config: { ...cfg, id: newId },
      position: v.position,
      createdBy: ctx.actorUserId,
      createdAt: ctx.at,
      updatedAt: ctx.at,
    });
    map.set(ViewId.parse(v.id), newId);
  }
  return map;
}
