import type { FileId, PageId, WorkspaceId } from "@tn/core/contracts";
import type { WriteTx } from "../../../../db/tx.ts";

export type DeriveFilesPort = {
  setPageRefs(
    tx: WriteTx,
    input: { workspaceId: WorkspaceId; pageId: PageId; fileIds: readonly FileId[] },
  ): Promise<void>;
};
