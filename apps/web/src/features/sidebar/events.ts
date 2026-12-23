// Applying /ws page events to the normalized tree (SKILL §9): version-gated updates, removals for
// subtree events, and a reload when an event names a page this store has never seen.
import type { PageEvent, PageId, TeamRef } from "@tn/core/contracts";
import type { SocketEvent } from "../../common/realtime/index.ts";
import {
  fromCreated,
  patchPage,
  removeSubtrees,
  restampTeam,
  withoutPage,
  type TreePages,
} from "./tree.ts";
import type { PendingMap } from "./types.ts";

type Teams = readonly Pick<TeamRef, "id">[];

interface EventParams {
  pages: TreePages;
  teams: Teams;
  event: SocketEvent;
  pending: PendingMap;
}

export interface EventResult {
  pages: TreePages;
  /** True when the event names ids this store cannot render (a page moved in from a hidden team). */
  reload: boolean;
}

function hasUnknown(pages: TreePages, ids: readonly PageId[]): boolean {
  return ids.some((id) => pages[id] === undefined);
}

/** The tree holds joined teams only; the socket also delivers events of other readable teams. */
function isListed(teams: Teams, teamId: PageEvent["teamId"]): boolean {
  return teams.some((team) => team.id === teamId);
}

function settlePending(pending: PendingMap, clientMutationId: string | undefined, kind: string): void {
  if (clientMutationId === undefined) return;
  const entry = pending.get(clientMutationId);
  if (entry !== undefined && entry.kind === kind) pending.delete(clientMutationId);
}

function applyCreated({ pages, teams, pending }: EventParams, event: PageEvent): EventResult {
  if (event.event !== "page.created") return { pages, reload: false };
  const entry = event.clientMutationId === undefined ? undefined : pending.get(event.clientMutationId);
  const own = entry?.kind === "create";
  const local = pages[event.pageId];
  const stale = local !== undefined && event.version <= local.version;
  // A team we join or create later arrives with the access-changed reload.
  const unlisted = local === undefined && !isListed(teams, event.teamId);
  if (!own && (stale || unlisted)) return { pages, reload: false };
  const created = fromCreated(event);
  // An event without an icon says nothing about it.
  if (event.icon === undefined && local !== undefined) created.icon = local.icon;
  const next = own ? withoutPage(pages, entry.pageId) : pages;
  settlePending(pending, event.clientMutationId, "create");
  // Sub-pages that came with it (a duplicate) are only in the tree, which is authorized per user.
  return { pages: { ...next, [created.id]: created }, reload: event.hasChildren === true };
}

function applyUpdated(pages: TreePages, event: PageEvent, pending: PendingMap): EventResult {
  if (event.event !== "page.updated") return { pages, reload: false };
  const local = pages[event.pageId];
  if (local === undefined || event.version <= local.version) return { pages, reload: false };
  settlePending(pending, event.clientMutationId, "rename");
  const patch = {
    version: event.version,
    ...(event.changed.title === undefined ? {} : { title: event.changed.title }),
    ...(event.changed.icon === undefined ? {} : { icon: event.changed.icon }),
  };
  return { pages: patchPage(pages, event.pageId, patch), reload: false };
}

function applyMoved({ pages, teams, pending }: EventParams, event: PageEvent): EventResult {
  if (event.event !== "page.moved") return { pages, reload: false };
  const local = pages[event.pageId];
  if (local !== undefined && event.version <= local.version) return { pages, reload: false };
  if (!isListed(teams, event.teamId)) {
    // Moved out of the teams we list: it leaves the tree.
    settlePending(pending, event.clientMutationId, "move");
    return { pages: removeSubtrees(pages, [event.pageId, ...event.movedIds]), reload: false };
  }
  if (hasUnknown(pages, [event.pageId, ...event.movedIds])) return { pages, reload: true };
  settlePending(pending, event.clientMutationId, "move");
  const moved = patchPage(pages, event.pageId, {
    teamId: event.teamId,
    parentType: event.parentType,
    parentPageId: event.parentPageId,
    position: event.position,
    version: event.version,
  });
  return { pages: restampTeam(moved, event.movedIds, event.teamId), reload: false };
}

function applyRestored({ pages, teams }: EventParams, event: PageEvent): EventResult {
  if (event.event !== "page.restored") return { pages, reload: false };
  if (!isListed(teams, event.teamId)) return { pages, reload: false };
  if (hasUnknown(pages, event.pageIds)) return { pages, reload: true };
  const restored = patchPage(pages, event.pageId, {
    teamId: event.teamId,
    parentType: event.parentType,
    parentPageId: event.parentPageId,
    position: event.position,
  });
  return { pages: restampTeam(restored, event.pageIds, event.teamId), reload: false };
}

function applyRemoved(pages: TreePages, event: PageEvent, pending: PendingMap): EventResult {
  if (event.event === "page.trashed") settlePending(pending, event.clientMutationId, "trash");
  if (event.event === "page.trashed" || event.event === "page.left" || event.event === "page.deleted") {
    return { pages: removeSubtrees(pages, event.pageIds), reload: false };
  }
  return { pages, reload: false };
}

/** Null when the message is not a page event (database events land in their own store). */
export function applyEventToPages(params: EventParams): EventResult | null {
  const { pages, event, pending } = params;
  if (!event.event.startsWith("page.")) return null;
  switch (event.event) {
    case "page.created":
      return applyCreated(params, event);
    case "page.updated":
      return applyUpdated(pages, event, pending);
    case "page.moved":
      return applyMoved(params, event);
    case "page.restored":
      return applyRestored(params, event);
    case "page.trashed":
    case "page.left":
    case "page.deleted":
      return applyRemoved(pages, event, pending);
    default:
      return { pages, reload: false };
  }
}
