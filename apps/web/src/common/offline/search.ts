import {
  CollectionBundle,
  PageDetail,
  PageId,
  PageTree,
  type PageSummary,
  type Property,
  type PropertyId,
  RichText,
  type Row,
  RowsPage,
  type SearchHit,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { filesText, plainText } from "@tn/core/domain";
import { OutboxItem, ResponseRow, getUserDb } from "./db.ts";
import { overlayPending } from "./overlay.ts";

const BUNDLE_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/collections\/([^/?#]+)(?:\?|$)/;
const ROWS_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/collections\/([^/?#]+)\/rows(?:\?|$)/;
const PAGE_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/pages\/([^/?#]+)(?:\?|$)/;
const TREE_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/pages\/tree(?:\?|$)/;
const SNIPPET_MAX = 200;

export interface SearchCacheOptions {
  userId: UserId;
  workspaceId: WorkspaceId;
  q: string;
  limit?: number;
}

interface CollectionMeta {
  title: string;
  teamId: TeamId;
  titlePropId: PropertyId | null;
  propTypes: Map<string, Property["def"]["type"]>;
  optionNames: Map<string, Map<string, string>>;
}

interface CachedWorkspace {
  bundles: Map<string, CollectionBundle>;
  rowPages: Array<{ collectionId: string; rows: Row[] }>;
  pagesById: Map<string, PageSummary>;
}

function buildCollectionMeta(bundle: CollectionBundle): CollectionMeta {
  const propTypes = new Map<string, Property["def"]["type"]>();
  const optionNames = new Map<string, Map<string, string>>();
  let titlePropId: PropertyId | null = null;
  for (const prop of bundle.properties) {
    propTypes.set(prop.def.id, prop.def.type);
    if (prop.def.type === "title" && titlePropId === null) titlePropId = prop.def.id;
    if (prop.def.type === "select" || prop.def.type === "status") {
      optionNames.set(prop.def.id, new Map(prop.def.config.options.map((o) => [o.id, o.name])));
    }
  }
  return { title: bundle.collection.title, teamId: bundle.collection.teamId, titlePropId, propTypes, optionNames };
}

function addPage(pagesById: Map<string, PageSummary>, page: PageSummary, overwrite: boolean): void {
  if (page.trashedAt !== null) return;
  if (overwrite || !pagesById.has(page.id)) pagesById.set(page.id, page);
}

function collectResponse(cached: CachedWorkspace, key: string, body: unknown): void {
  if (TREE_KEY.test(key)) {
    const parsed = PageTree.safeParse(body);
    if (parsed.success) parsed.data.pages.forEach((p) => addPage(cached.pagesById, p, false));
    return;
  }
  if (PAGE_KEY.test(key)) {
    const parsed = PageDetail.safeParse(body);
    if (parsed.success) addPage(cached.pagesById, parsed.data.page, true);
    return;
  }
  const rowsMatch = ROWS_KEY.exec(key);
  if (rowsMatch?.[1] !== undefined) {
    const parsed = RowsPage.safeParse(body);
    if (parsed.success) cached.rowPages.push({ collectionId: rowsMatch[1], rows: parsed.data.rows });
    return;
  }
  if (BUNDLE_KEY.test(key)) {
    const parsed = CollectionBundle.safeParse(body);
    if (parsed.success) cached.bundles.set(parsed.data.collection.id, parsed.data);
  }
}

async function readWorkspaceCache(userId: UserId, workspaceId: WorkspaceId): Promise<CachedWorkspace> {
  const cached: CachedWorkspace = { bundles: new Map(), rowPages: [], pagesById: new Map() };
  const db = await getUserDb(userId);
  const rawOutbox = await db.getAllFromIndex("outbox", "byWorkspace", workspaceId);
  const outbox = rawOutbox.flatMap((item) => {
    const parsed = OutboxItem.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  const tx = db.transaction("responses", "readonly");
  let cursor = await tx.store.index("byWorkspace").openCursor(workspaceId);
  while (cursor !== null) {
    const parsed = ResponseRow.safeParse(cursor.value);
    if (parsed.success) {
      const key = String(cursor.primaryKey);
      collectResponse(cached, key, overlayPending(key, parsed.data.body, outbox));
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return cached;
}

function rowTitle(row: Row, meta: CollectionMeta | undefined): string {
  if (meta?.titlePropId !== null && meta?.titlePropId !== undefined) {
    const parsed = RichText.safeParse(row.props[meta.titlePropId]);
    if (parsed.success) return plainText(parsed.data);
  }
  return row.title;
}

function propTextValue(type: Property["def"]["type"] | undefined, raw: unknown, options: Map<string, string> | undefined): string | null {
  if (type === "text") {
    const parsed = RichText.safeParse(raw);
    return parsed.success ? plainText(parsed.data) : null;
  }
  if ((type === "select" || type === "status") && typeof raw === "string") {
    return options?.get(raw) ?? null;
  }
  if (type === "files") {
    const text = filesText(raw);
    return text === "" ? null : text;
  }
  if (type === "url" && typeof raw === "string") {
    return raw;
  }
  return null;
}

function searchablePropValues(row: Row, meta: CollectionMeta | undefined): string[] {
  if (meta === undefined) return [];
  const values: string[] = [];
  for (const [propId, raw] of Object.entries(row.props)) {
    const value = propTextValue(meta.propTypes.get(propId), raw, meta.optionNames.get(propId));
    if (value !== null) values.push(value);
  }
  return values;
}

interface MatchRowInput {
  row: Row;
  meta: CollectionMeta | undefined;
  pagesById: Map<string, PageSummary>;
  needle: string;
}

function matchRow({ row, meta, pagesById, needle }: MatchRowInput): SearchHit | null {
  const title = rowTitle(row, meta);
  const titleMatch = title.toLowerCase().includes(needle);
  const matchedValue = searchablePropValues(row, meta).find((v) => v.toLowerCase().includes(needle));
  if (!titleMatch && matchedValue === undefined) return null;
  const pageId = PageId.safeParse(row.id);
  const teamId = meta?.teamId ?? pagesById.get(row.id)?.teamId;
  if (!pageId.success || teamId === undefined) return null;
  return {
    pageId: pageId.data,
    title,
    teamId,
    parentTitle: meta?.title ?? null,
    snippet: matchedValue === undefined ? null : matchedValue.slice(0, SNIPPET_MAX),
    updatedAt: row.updatedAt,
    kind: "row",
  };
}

function matchPage(page: PageSummary, cached: CachedWorkspace, needle: string): SearchHit | null {
  if (!page.title.toLowerCase().includes(needle)) return null;
  const parentTitle =
    page.parentPageId !== null
      ? (cached.pagesById.get(page.parentPageId)?.title ?? null)
      : page.collectionId !== null
        ? (cached.bundles.get(page.collectionId)?.collection.title ?? null)
        : null;
  return {
    pageId: page.id,
    title: page.title,
    teamId: page.teamId,
    parentTitle,
    snippet: null,
    updatedAt: page.updatedAt,
    kind: page.parentType === "collection" ? "row" : "page",
  };
}

/** Searches cached pages and database rows (with queued outbox patches overlaid) for `workspaceId`. */
export async function searchCache({ userId, workspaceId, q, limit = 20 }: SearchCacheOptions): Promise<SearchHit[]> {
  const needle = q.trim().toLowerCase();
  if (needle === "" || limit <= 0) return [];
  const cached = await readWorkspaceCache(userId, workspaceId);
  const metas = new Map([...cached.bundles.entries()].map(([id, b]) => [id, buildCollectionMeta(b)]));
  const hits = new Map<string, SearchHit>();

  for (const { collectionId, rows } of cached.rowPages) {
    const meta = metas.get(collectionId);
    for (const row of rows) {
      const hit = matchRow({ row, meta, pagesById: cached.pagesById, needle });
      if (hit !== null) hits.set(hit.pageId, hit);
    }
  }
  for (const page of cached.pagesById.values()) {
    if (hits.has(page.id)) continue;
    const hit = matchPage(page, cached, needle);
    if (hit !== null) hits.set(hit.pageId, hit);
  }

  return [...hits.values()]
    .sort((a, b) => (a.updatedAt > b.updatedAt ? -1 : a.updatedAt < b.updatedAt ? 1 : 0))
    .slice(0, limit);
}
