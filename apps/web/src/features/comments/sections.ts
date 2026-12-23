// The panel's list of a page's threads: one flat list by recent activity, filtered by status and person.
import type { Thread, ThreadId, UserId } from "@tn/core/contracts";
import { knownAnchor } from "./types.ts";

export type PanelTab = "open" | "resolved";

export interface PanelEntry {
  thread: Thread;
  /** A page-level discussion, or one hanging in the text (range or block). */
  kind: "page" | "inline";
  /** What an inline thread lost: "text" shows "Text deleted", "block" shows "Block deleted". */
  orphan: "text" | "block" | null;
}

export interface PanelFilter {
  tab: PanelTab;
  /** The frozen order from `extendOrder`; omitted means by recent activity. */
  order?: readonly ThreadId[];
  /** Only threads this person commented in. */
  personId?: UserId;
  /** Inline threads whose anchor is no longer on the page. */
  orphaned?: ReadonlySet<ThreadId>;
}

function activityOf(thread: Thread): number {
  // An older server sends no `lastActivityAt`; the parse default is the epoch.
  return Math.max(Date.parse(thread.lastActivityAt), Date.parse(thread.createdAt));
}

/** Most recent activity first, ties by id: the server's order. */
function byActivity(a: Thread, b: Thread): number {
  return activityOf(b) - activityOf(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The order held while the panel is open: known threads never move, and ones that arrive later go to the end
 * (they sort to the top on the next open). Returns `order` itself when there is nothing new.
 */
export function extendOrder(order: readonly ThreadId[], threads: readonly Thread[]): readonly ThreadId[] {
  const known = new Set(order);
  const fresh = threads.filter((thread) => !known.has(thread.id));
  return fresh.length === 0 ? order : [...order, ...fresh.sort(byActivity).map((thread) => thread.id)];
}

/** Everyone with a comment that still has text, for the person filter. */
export function threadAuthors(threads: readonly Thread[]): UserId[] {
  const ids = threads.flatMap((thread) => thread.comments.filter((c) => c.deletedAt === null).map((c) => c.author.id));
  return [...new Set(ids)];
}

function entryOf(thread: Thread, orphaned: ReadonlySet<ThreadId> | undefined): PanelEntry {
  const { kind } = knownAnchor(thread);
  if (kind === "page") return { thread, kind: "page", orphan: null };
  const lost = orphaned?.has(thread.id) === true;
  return { thread, kind: "inline", orphan: lost ? (kind === "range" ? "text" : "block") : null };
}

export function panelEntries(threads: readonly Thread[], filter: PanelFilter): PanelEntry[] {
  const { tab, order = [], personId, orphaned } = filter;
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return extendOrder(order, threads)
    .map((id) => byId.get(id))
    .filter((thread) => thread !== undefined)
    .filter((thread) => (thread.resolvedAt !== null) === (tab === "resolved"))
    .filter((thread) => personId === undefined || threadAuthors([thread]).includes(personId))
    .map((thread) => entryOf(thread, orphaned));
}
