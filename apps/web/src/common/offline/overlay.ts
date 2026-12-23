import { RowsPage } from "@tn/core/contracts";
import { z } from "zod";
import type { OutboxItem } from "./db.ts";
import { workspaceIdOfPath } from "./keys.ts";

const ROWS_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/collections\/[^/?#]+\/rows(?:\?|$)/;
const ROW_PATCH_PATH = /^\/api\/v1\/workspaces\/([^/?#]+)\/rows\/([^/?#]+)$/;
const PatchBody = z.object({ props: z.record(z.string(), z.unknown()) });
// Loose: keeps every field the cached body carries (a newer server may add some) while we touch only `props`.
const CachedRows = z.looseObject({ rows: z.array(z.looseObject({ id: z.string(), props: z.record(z.string(), z.unknown()) })) });

const TREE_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/pages\/tree(?:\?|$)/;
const DETAIL_KEY = /^\/api\/v1\/workspaces\/[^/?#]+\/pages\/([^/?#]+)(?:\?|$)/;
const PAGE_PATH = /^\/api\/v1\/workspaces\/([^/?#]+)\/pages\/([^/?#]+)$/;
const TitleBody = z.object({ title: z.string() });
const CachedDetail = z.looseObject({ page: z.looseObject({ id: z.string(), title: z.string() }) });
const CachedTree = z.looseObject({ pages: z.array(z.looseObject({ id: z.string(), title: z.string() })) });

const CoverBody = z.object({ cover: z.unknown() });

type Props = Record<string, unknown>;

/** Newest queued cover per page of `workspaceId`. */
function coversByPage(workspaceId: string, items: readonly OutboxItem[]): Map<string, unknown> {
  const covers = new Map<string, unknown>();
  for (const item of items) {
    if (item.kind !== "page.cover" || item.workspaceId !== workspaceId) continue;
    const match = PAGE_PATH.exec(item.path);
    const body = CoverBody.safeParse(item.body);
    if (match?.[1] === workspaceId && body.success) covers.set(match[2] ?? "", body.data.cover);
  }
  return covers;
}

function overlayDetailCover(body: unknown, covers: ReadonlyMap<string, unknown>): unknown {
  const detail = CachedDetail.safeParse(body);
  if (!detail.success || !covers.has(detail.data.page.id)) return body;
  return { ...detail.data, page: { ...detail.data.page, cover: covers.get(detail.data.page.id) } };
}

/** Newest queued title per page of `workspaceId` (items are FIFO, so the last one wins). */
function titlesByPage(workspaceId: string, items: readonly OutboxItem[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== "page.title" || item.workspaceId !== workspaceId) continue;
    const match = PAGE_PATH.exec(item.path);
    const body = TitleBody.safeParse(item.body);
    if (match?.[1] === workspaceId && body.success) titles.set(match[2] ?? "", body.data.title);
  }
  return titles;
}

function overlayTitles(key: string, body: unknown, titles: ReadonlyMap<string, string>): unknown {
  if (titles.size === 0) return body;
  if (TREE_KEY.test(key)) {
    const tree = CachedTree.safeParse(body);
    if (!tree.success || !tree.data.pages.some((page) => titles.has(page.id))) return body;
    return { ...tree.data, pages: tree.data.pages.map((page) => ({ ...page, title: titles.get(page.id) ?? page.title })) };
  }
  const detail = CachedDetail.safeParse(body);
  if (!detail.success) return body;
  const title = titles.get(detail.data.page.id);
  return title === undefined ? body : { ...detail.data, page: { ...detail.data.page, title } };
}

/** Queued patches of `workspaceId`, grouped by row id, in FIFO order. */
function patchesByRow(workspaceId: string, items: readonly OutboxItem[]): Map<string, Props[]> {
  const byRow = new Map<string, Props[]>();
  for (const item of items) {
    const match = item.workspaceId === workspaceId ? ROW_PATCH_PATH.exec(item.path) : null;
    const patch = PatchBody.safeParse(item.body);
    if (match?.[1] !== workspaceId || !patch.success) continue;
    const rowId = match[2] ?? "";
    byRow.set(rowId, [...(byRow.get(rowId) ?? []), patch.data.props]);
  }
  return byRow;
}

function applyPatches(base: Props, patches: readonly Props[]): Props {
  const props = { ...base };
  for (const patch of patches) {
    for (const [propertyId, value] of Object.entries(patch)) {
      if (value === null) delete props[propertyId];
      else props[propertyId] = value;
    }
  }
  return props;
}

/**
 * Applies queued writes to a cached body so an offline reader sees its own edits (pure): page renames on
 * `.../pages/:id` and `.../pages/tree`, row patches on `.../collections/:id/rows*`. For rows, `version` stays as cached (the server owns it) and a
 * `null` value clears the property. `items` are in FIFO order, so a later patch of the same property wins.
 * Any other key, an unknown body shape or no matching item returns `body` itself.
 */
export function overlayPending(key: string, body: unknown, items: readonly OutboxItem[]): unknown {
  const workspaceId = workspaceIdOfPath(key);
  if (workspaceId === null || items.length === 0) return body;
  if (TREE_KEY.test(key)) return overlayTitles(key, body, titlesByPage(workspaceId, items));
  if (DETAIL_KEY.test(key)) {
    return overlayDetailCover(overlayTitles(key, body, titlesByPage(workspaceId, items)), coversByPage(workspaceId, items));
  }
  if (!ROWS_KEY.test(key)) return body;
  const page = CachedRows.safeParse(body);
  if (!page.success || !RowsPage.safeParse(body).success) return body;

  const byRow = patchesByRow(workspaceId, items);
  const covers = coversByPage(workspaceId, items);
  if (!page.data.rows.some((row) => byRow.has(row.id) || covers.has(row.id))) return body;
  const rows = page.data.rows.map((row) => {
    const patches = byRow.get(row.id);
    const patched = patches === undefined ? row : { ...row, props: applyPatches(row.props, patches) };
    return covers.has(row.id) ? { ...patched, cover: covers.get(row.id) } : patched;
  });
  return { ...page.data, rows };
}
