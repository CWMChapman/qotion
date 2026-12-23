import { UserId, type PageId, type WatchState } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { pageWatches } from "../tables.ts";

/** Returns the caller's explicit watch state for `pageId` in the scoped workspace, or `"default"`. */
export async function getWatchState(
  s: ScopedRead,
  userId: UserId,
  pageId: PageId,
): Promise<WatchState> {
  const [row] = await s.orm
    .select({ state: pageWatches.state })
    .from(pageWatches)
    .where(
      and(
        eq(pageWatches.workspaceId, s.workspaceId),
        eq(pageWatches.userId, userId),
        eq(pageWatches.pageId, pageId),
      ),
    )
    .limit(1);
  if (row === undefined) return "default";
  if (row.state === "watch" || row.state === "mute") return row.state;
  throw new Error(`page_watches has unknown state ${row.state}`);
}

/** Sets or clears (`"default"`) the caller's explicit watch row for `pageId`. */
export async function setWatchState(
  s: Scoped,
  input: { userId: UserId; pageId: PageId; state: WatchState; now: Date },
): Promise<void> {
  if (input.state === "default") {
    await s.tx.orm
      .delete(pageWatches)
      .where(
        and(
          eq(pageWatches.workspaceId, s.workspaceId),
          eq(pageWatches.userId, input.userId),
          eq(pageWatches.pageId, input.pageId),
        ),
      );
    return;
  }

  await s.tx.orm
    .insert(pageWatches)
    .values({
      workspaceId: s.workspaceId,
      userId: input.userId,
      pageId: input.pageId,
      state: input.state,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: [pageWatches.workspaceId, pageWatches.userId, pageWatches.pageId],
      set: {
        state: input.state,
        updatedAt: input.now,
      },
    });
}

/** Lists all explicit watch and mute user ids for `pageId` in the scoped workspace. */
export async function listPageWatchOverrides(
  s: ScopedRead,
  pageId: PageId,
): Promise<{ watches: UserId[]; mutes: UserId[] }> {
  const rows = await s.orm
    .select({ userId: pageWatches.userId, state: pageWatches.state })
    .from(pageWatches)
    .where(and(eq(pageWatches.workspaceId, s.workspaceId), eq(pageWatches.pageId, pageId)));
  const watches: UserId[] = [];
  const mutes: UserId[] = [];
  for (const row of rows) {
    const uid = UserId.parse(row.userId);
    if (row.state === "watch") watches.push(uid);
    else if (row.state === "mute") mutes.push(uid);
  }
  return { watches, mutes };
}
