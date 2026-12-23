import type { FileId, WorkspaceId } from "@tn/core/contracts";

// Storage keys come from ids only, never from the user-supplied file name.
const base = (workspaceId: WorkspaceId, fileId: FileId): string => `${workspaceId}/${fileId}`;

/** Where the client's bytes land first (PUT / presigned PUT). Never served. */
export const uploadKeyFor = (workspaceId: WorkspaceId, fileId: FileId): string => `${base(workspaceId, fileId)}/upload`;
/** The completed upload (non-images are served from here). */
export const finalKeyFor = (workspaceId: WorkspaceId, fileId: FileId): string => `${base(workspaceId, fileId)}/final`;
/** Metadata-stripped image (images are served from here). */
export const cleanKeyFor = (workspaceId: WorkspaceId, fileId: FileId): string => `${base(workspaceId, fileId)}/clean`;
export const thumbKeyFor = (workspaceId: WorkspaceId, fileId: FileId): string => `${base(workspaceId, fileId)}/thumb`;

export const allKeysFor = (workspaceId: WorkspaceId, fileId: FileId): string[] => [
  uploadKeyFor(workspaceId, fileId),
  finalKeyFor(workspaceId, fileId),
  cleanKeyFor(workspaceId, fileId),
  thumbKeyFor(workspaceId, fileId),
];
