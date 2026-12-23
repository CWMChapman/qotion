import type { PageId } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { AppError } from "../../../errors.ts";

export type Sibling = { id: PageId; position: string };

/**
 * The position key for a page placed right after `afterId` (`null` = first) among `siblings`, which are
 * the non-trashed children of the destination in (position, id) order and never include the page being
 * placed. Equal keys (two concurrent inserts) are ties broken by id, so the new key goes
 * between `afterId`'s key and the next strictly greater one.
 */
export function positionAfter(siblings: readonly Sibling[], afterId: PageId | null): string {
  if (afterId === null) return keyBetween(null, siblings[0]?.position ?? null);
  const index = siblings.findIndex((sibling) => sibling.id === afterId);
  const after = siblings[index];
  if (after === undefined) throw new AppError("NOT_FOUND");
  const next = siblings.slice(index + 1).find((sibling) => sibling.position > after.position);
  return keyBetween(after.position, next?.position ?? null);
}

/** The key after the last sibling (a restored page landing at a team root). */
export function positionLast(siblings: readonly Sibling[]): string {
  return positionAfter(siblings, siblings[siblings.length - 1]?.id ?? null);
}
