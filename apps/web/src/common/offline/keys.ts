import type { UserId } from "@tn/core/contracts";

// Names are versioned by the `tn:v1:` prefix (team-notes-coding §5): a new layout takes a new prefix.

export const userDbName = (userId: UserId): string => `tn:v1:${userId}`;

/** Name of the y-indexeddb database holding one page's local Yjs state. */
export const docName = (userId: UserId, pageId: string): string => `tn:v1:${userId}:${pageId}`;

const WORKSPACE_PATH = /^\/api\/v1\/workspaces\/([^/?#]+)(?:[/?#]|$)/;

/** The `:workspaceId` segment of `/api/v1/workspaces/<id>[/...]`; null for `/me`, `/me/prefs`, `/workspaces`. */
export function workspaceIdOfPath(path: string): string | null {
  return WORKSPACE_PATH.exec(path)?.[1] ?? null;
}
