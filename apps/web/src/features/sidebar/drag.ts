import type { PageId } from "@tn/core/contracts";

/** Which third of a row a drag is over: its top/bottom edges reorder, its middle reparents under it. */
export type DropZone = "before" | "after" | "inside";

export const EDGE_RATIO = 0.25;

export function dropZone(clientY: number, rect: { top: number; height: number }): DropZone {
  if (rect.height <= 0) return "after";
  const offset = clientY - rect.top;
  if (offset < rect.height * EDGE_RATIO) return "before";
  if (offset > rect.height * (1 - EDGE_RATIO)) return "after";
  return "inside";
}

/** `pageId` and every page below it in the loaded tree: none of them can become its parent. */
export function descendantsOf(pageId: PageId, children: Readonly<Record<string, readonly PageId[]>>): Set<PageId> {
  const found = new Set<PageId>([pageId]);
  // A Set iterates over entries added during the loop, so this walks the whole subtree.
  for (const current of found) {
    for (const childId of children[`page:${current}`] ?? []) found.add(childId);
  }
  return found;
}
