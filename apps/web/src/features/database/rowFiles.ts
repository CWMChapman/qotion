// Uploads for a row's files property. The file belongs to the row's page; the row write then names it.
import { FILE_NAME_MAX, FileId, type FileItem, type RowId } from "@tn/core/contracts";
import { uploadFile } from "../../common/files/upload.ts";
import type { Ctx, DatabaseActions } from "./actions.ts";

export const rowFileActions = (c: Ctx): Pick<DatabaseActions, "uploadRowFile"> => ({
  uploadRowFile: async (rowId: RowId, file: File): Promise<FileItem> => {
    const { account, userId, workspaceId } = c.scope();
    const path = await uploadFile({ workspaceId, pageId: rowId, file, account, userId });
    return {
      kind: "file",
      fileId: FileId.parse(path.split("/").at(-1)),
      name: file.name.slice(0, FILE_NAME_MAX) || "file",
      ...(file.type === "" ? {} : { mime: file.type.slice(0, 200) }),
    };
  },
});
