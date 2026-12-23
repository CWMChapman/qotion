import type { CollectionId, PatchRowBody, RowId } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { livePosition, lockRowOrder, neighbourPosition } from "./repo.ts";

export type RowMove = NonNullable<PatchRowBody["move"]>;

/**
 * The server-minted key for a move: directly after `afterRowId`, else directly before `beforeRowId`, else null
 * (unchanged). `beforeRowId` is only a hint when `afterRowId` is given, so a stale one is never read.
 */
export async function positionForMove(
  s: Scoped,
  collectionId: CollectionId,
  { movingId, move }: { movingId: RowId; move: RowMove },
): Promise<string | null> {
  await lockRowOrder(s, collectionId);
  const anchorId = move.afterRowId ?? move.beforeRowId;
  if (anchorId === null) return null;
  const anchor = anchorId === movingId ? null : await livePosition(s, collectionId, anchorId);
  if (anchor === null) {
    throw new AppError("VALIDATION_FAILED", "The anchor is not another live row in this collection", {
      reason: "BAD_ANCHOR",
    });
  }
  const side = move.afterRowId === null ? "before" : "after";
  const other = await neighbourPosition(s, collectionId, { position: anchor, side, movingId });
  return side === "after" ? keyBetween(anchor, other) : keyBetween(other, anchor);
}
