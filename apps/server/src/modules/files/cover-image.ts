import { PageId, type FileId, type WorkspaceId } from "@tn/core/contracts";
import { getFile, type Orm } from "./repo.ts";

/**
 * The origin page of an uploaded image of this workspace that a page may use as its cover, or null (unknown,
 * another workspace, not an image, not yet uploaded, failed or deleted).
 */
export async function findImageFile(orm: Orm, workspaceId: WorkspaceId, fileId: FileId): Promise<{ originPageId: PageId } | null> {
  const file = await getFile(orm, fileId);
  if (file === null || file.workspaceId !== workspaceId) return null;
  const mime = file.sniffedMime ?? file.mime;
  const live = file.status === "processing" || file.status === "ready";
  if (!live || !mime.startsWith("image/") || mime === "image/svg+xml") return null;
  return { originPageId: PageId.parse(file.pageId) };
}

/** Like `findImageFile`, for any type: the origin page of an uploaded, not failed or deleted, file of this workspace. */
export async function findUploadedFile(orm: Orm, workspaceId: WorkspaceId, fileId: FileId): Promise<{ originPageId: PageId } | null> {
  const file = await getFile(orm, fileId);
  if (file === null || file.workspaceId !== workspaceId) return null;
  if (file.status !== "processing" && file.status !== "ready") return null;
  return { originPageId: PageId.parse(file.pageId) };
}
