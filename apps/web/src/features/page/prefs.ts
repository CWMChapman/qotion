// Full width and Small text: page settings every member and device sees, read from and written to the page store.
import { useEffect } from "react";
import { z } from "zod";
import type { PageDetail, UserId } from "@tn/core/contracts";
import { matchPattern, useLocation } from "../../common/routing/index.ts";
import { useOfflineStore } from "../offline/index.ts";
import { pageActions, pageStore } from "./store.ts";
import { usePage } from "./useStore.ts";

export interface PagePrefs {
  fullWidth: boolean;
  smallText: boolean;
}

const PAGE_PATTERN = "/u/:n/w/:slug/p/:pageId";

function routePageId(pathname: string): string | undefined {
  return matchPattern(PAGE_PATTERN, pathname)?.["pageId"];
}

function openDetail(pageId: string | undefined): PageDetail | null {
  const { detail } = pageStore.getState();
  return detail?.page.id === pageId ? (detail ?? null) : null;
}

// Settings used to live only in this browser; what is left there moves to the server once, page by page.
const LegacySchema = z.object({
  v: z.literal(2),
  pages: z.record(z.string(), z.object({ fullWidth: z.boolean(), smallText: z.boolean() })),
});
const legacyKey = (userId: UserId): string => `tn:v2:page-prefs:${userId}`;

function readLegacy(userId: UserId): Record<string, PagePrefs> {
  try {
    const parsed = LegacySchema.safeParse(JSON.parse(window.localStorage.getItem(legacyKey(userId)) ?? "null"));
    return parsed.success ? parsed.data.pages : {};
  } catch {
    return {};
  }
}

function dropLegacy(userId: UserId, pageId: string): void {
  const { [pageId]: dropped, ...rest } = readLegacy(userId);
  if (dropped === undefined) return;
  try {
    if (Object.keys(rest).length === 0) window.localStorage.removeItem(legacyKey(userId));
    else window.localStorage.setItem(legacyKey(userId), JSON.stringify({ v: 2, pages: rest }));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

const FIELDS = ["fullWidth", "smallText"] as const;
const migrating = new Set<string>();

/** The settings on here that the server has off: never turns one off. */
function missingOnServer(local: PagePrefs, page: PageDetail["page"]): Partial<PagePrefs> {
  return Object.fromEntries(FIELDS.filter((field) => local[field] && page[field] !== true).map((field) => [field, true]));
}

async function migrateLegacy(userId: UserId, pageId: string): Promise<void> {
  const local = readLegacy(userId)[pageId];
  const detail = openDetail(pageId);
  if (local === undefined || detail === null || !detail.canEdit || migrating.has(pageId)) return;
  const patch = missingOnServer(local, detail.page);
  if (Object.keys(patch).length === 0) return dropLegacy(userId, pageId);
  migrating.add(pageId);
  await pageActions.setPageFormat(detail.page.id, patch, { quiet: true });
  migrating.delete(pageId);
  // A refused write rolls back, so the local value is kept for the next visit.
  const saved = openDetail(pageId)?.page;
  if (saved !== undefined && Object.keys(missingOnServer(local, saved)).length === 0) dropLegacy(userId, pageId);
}

/** Without `pageId`, applies to the page of the current route; outside a page route it does nothing. */
export function setPagePref(userId: UserId, patch: Partial<PagePrefs>, pageId?: string): void {
  const detail = openDetail(pageId ?? routePageId(window.location.pathname));
  if (detail === null || !detail.canEdit) return;
  // The choice made now replaces whatever this browser still holds.
  dropLegacy(userId, detail.page.id);
  void pageActions.setPageFormat(detail.page.id, patch);
}

/** Without `pageId`, reads the page of the current route. */
export function usePagePrefs(userId: UserId, pageId?: string): PagePrefs {
  const { pathname } = useLocation();
  const target = pageId ?? routePageId(pathname);
  const fullWidth = usePage((state) => state.detail?.page.id === target && state.detail?.page.fullWidth === true);
  const smallText = usePage((state) => state.detail?.page.id === target && state.detail?.page.smallText === true);
  // Only a copy the server has just confirmed is compared with the local one.
  const editable = usePage((state) => !state.loading && state.detail?.page.id === target && state.detail?.canEdit === true);
  const offline = useOfflineStore((state) => !state.online || !state.reachable);
  useEffect(() => {
    if (target !== undefined && editable && !offline) void migrateLegacy(userId, target);
  }, [userId, target, editable, offline]);
  return { fullWidth, smallText };
}
