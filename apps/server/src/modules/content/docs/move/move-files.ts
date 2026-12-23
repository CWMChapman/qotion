// The files of moved blocks: whoever reads the target page must be able to read them, also once the source is gone.
import type { FileId, PageId, WorkspaceId } from "@tn/core/contracts";
import * as Y from "yjs";
import type { WriteTx } from "../../../../db/tx.ts";
import { moveFileOrigin } from "../../../files/index.ts";
import { yDocToBlocks } from "../blocks/convert.ts";
import { extractFileIds, refIds, rowPropertyFiles } from "../derive/derive-blocks.ts";

type Tree = ReturnType<typeof yDocToBlocks>;

/** The files the body's blocks name. */
export function bodyFileIds(doc: Y.Doc): FileId[] {
  return extractFileIds(yDocToBlocks(doc));
}

/** The files named by these blocks and what is nested in them. */
export function blockFileIds(doc: Y.Doc, blockIds: readonly string[]): FileId[] {
  const wanted = new Set(blockIds);
  const find = (blocks: Tree): Tree => blocks.flatMap((block) => (wanted.has(String(block.id)) ? [block] : find(block.children)));
  return extractFileIds(find(yDocToBlocks(doc)));
}

type HandOver = {
  workspaceId: WorkspaceId;
  fromPageId: PageId;
  toPageId: PageId;
  /** Named by the moved blocks. */
  moved: readonly FileId[];
  /** Named by the source body after the move. */
  after: readonly FileId[];
};

/**
 * The target becomes the origin of the files that left the source with the blocks: not those its cover, properties
 * or other blocks still hold. Known limit: restoring an older version of the source brings back a block whose file
 * now belongs to the target (source-only readers cannot read it, and it goes with the target); needs a file copy.
 */
export async function handOverFiles(tx: WriteTx, move: HandOver): Promise<void> {
  const { workspaceId, fromPageId, toPageId } = move;
  const properties = (await rowPropertyFiles(tx, workspaceId, fromPageId)) ?? [];
  const kept = new Set(await refIds(tx, { workspaceId, pageId: fromPageId }, [...move.after, ...properties]));
  await moveFileOrigin(tx, { workspaceId, fromPageId, toPageId, fileIds: move.moved.filter((id) => !kept.has(id)) });
}
