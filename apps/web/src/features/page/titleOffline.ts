// Renames waiting in the outbox (the flusher replays them) and the toasts for a title that was not saved.
import type { PageId, UserId } from "@tn/core/contracts";
import { z } from "zod";
import { ApiError } from "../../common/api/index.ts";
import { isOfflineError } from "../../common/offline/errors.ts";
import { list, remove, type OutboxEntry } from "../../common/offline/outbox.ts";
import { subscribePending } from "../../common/offline/pending.ts";
import { toastStore } from "../../common/ui/index.ts";

const SAVE_FAILED = "Couldn't save the title — retry";
const SAVED_LATER = "You're offline. The title will be saved when you reconnect.";
const TitleBody = z.object({ title: z.string() });

interface Queued {
  userId: UserId;
  title: string;
}

/** Synchronous copy of the newest queued title per page, re-read from the outbox when it changes. */
const queued = new Map<PageId, Queued>();
let watching = false;
let readSeq = 0;

export function isOffline(err: unknown): boolean {
  return isOfflineError(err) || (err instanceof ApiError && (err.code === "NETWORK" || err.status === 0));
}

function queuedFor(entries: readonly OutboxEntry[], pageId: PageId): OutboxEntry[] {
  return entries.filter(({ item }) => item.kind === "page.title" && item.path.endsWith(`/pages/${pageId}`));
}

async function reread(): Promise<void> {
  const seq = ++readSeq;
  for (const [pageId, { userId }] of [...queued]) {
    // A wiped (signed-out) user has nothing queued.
    const entries = await list(userId).catch(() => []);
    if (seq !== readSeq) return;
    const body = TitleBody.safeParse(queuedFor(entries, pageId).at(-1)?.item.body);
    if (body.success) queued.set(pageId, { userId, title: body.data.title });
    else queued.delete(pageId);
  }
}

/** Records a rename that went to the outbox, and says so once until it is sent. */
export function noteQueuedTitle(userId: UserId, pageId: PageId, title: string): void {
  if (!watching) {
    subscribePending(() => void reread());
    watching = true;
  }
  const told = queued.has(pageId);
  queued.set(pageId, { userId, title });
  if (!told) toastStore.show({ message: SAVED_LATER });
}

/** The unsent title of a page, if any: newer than whatever a reload of that page shows. */
export function heldTitle(pageId: PageId): string | undefined {
  return queued.get(pageId)?.title;
}

export function forgetHeldTitle(pageId: PageId): void {
  queued.delete(pageId);
}

/** A newer title reached the server directly: an older queued one must not replay over it. */
export async function dropQueuedTitles(userId: UserId, pageId: PageId, before: string): Promise<void> {
  try {
    for (const entry of queuedFor(await list(userId), pageId)) {
      if (entry.item.createdAt < before) await remove(userId, entry.seq);
    }
  } catch (err) {
    console.error("could not drop a superseded title", err);
  }
}

export function showRenameConflict({ theirs, mine }: { theirs: string; mine: string }, takeMine: () => void): void {
  toastStore.show({
    message: `Someone renamed this page to “${theirs}”. Your title “${mine}” wasn't saved.`,
    action: { label: "Use mine", onAction: takeMine },
    durationMs: 30_000,
  });
}

export function showSaveFailed(retry: () => void): void {
  toastStore.show({ message: SAVE_FAILED, action: { label: "Retry", onAction: retry } });
}
