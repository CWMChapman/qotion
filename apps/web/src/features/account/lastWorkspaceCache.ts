import { WorkspaceId, type UserId, type WorkspaceSummary } from "@tn/core/contracts";
import { z } from "zod";

const LAST_WORKSPACE_PREFIX = "tn:v1:last-workspace:";

const CachedLastWorkspaceSchema = z.object({
  v: z.literal(1),
  workspaceId: WorkspaceId,
  pending: z.boolean(),
});

export type CachedLastWorkspace = z.infer<typeof CachedLastWorkspaceSchema>;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function lastWorkspaceKey(userId: UserId): string {
  return `${LAST_WORKSPACE_PREFIX}${userId}`;
}

export function readCachedLastWorkspace(
  userId: UserId,
  storage: Storage | null = defaultStorage(),
): CachedLastWorkspace | null {
  if (storage === null) return null;
  try {
    const raw = storage.getItem(lastWorkspaceKey(userId));
    if (raw === null) return null;
    const parsed = CachedLastWorkspaceSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      storage.removeItem(lastWorkspaceKey(userId));
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeCachedLastWorkspace(
  userId: UserId,
  workspaceId: WorkspaceId,
  pending: boolean,
): void {
  const storage = defaultStorage();
  if (storage === null) return;
  try {
    const payload: CachedLastWorkspace = { v: 1, workspaceId, pending };
    storage.setItem(lastWorkspaceKey(userId), JSON.stringify(payload));
  } catch {
    // Storage quota or private-mode restrictions must not block navigation.
  }
}

export function clearCachedLastWorkspace(userId: UserId, storage: Storage | null = defaultStorage()): void {
  if (storage === null) return;
  try {
    storage.removeItem(lastWorkspaceKey(userId));
  } catch {
    // Ignore storage errors on sign-out.
  }
}

/** The user's own personal workspace (they own it); a personal one they were merely added to is not theirs (W4-F2). */
export function findPersonalSlug(workspaces: readonly WorkspaceSummary[]): string {
  const personal =
    workspaces.find((w) => w.kind === "personal" && w.role === "owner") ??
    workspaces.find((w) => w.kind === "personal") ??
    workspaces[0];
  return personal?.slug ?? "";
}

export interface ChooseLandingInput {
  workspaces: readonly WorkspaceSummary[];
  serverLastWorkspaceId: WorkspaceId | null | undefined;
  cached: CachedLastWorkspace | null;
}

/**
 * Picks the landing workspace slug:
 * 1. Pending offline switch (if user is still a member) so stale read-cache does not revert it
 * 2. Server-stored lastWorkspaceId (if user is still a member)
 * 3. Local cached lastWorkspaceId (if server value is absent and user is still a member)
 * 4. Personal / first workspace default
 */
export function chooseLandingSlug(input: ChooseLandingInput): string {
  const { workspaces, serverLastWorkspaceId, cached } = input;
  if (cached?.pending === true) {
    const pendingMatch = workspaces.find((w) => w.id === cached.workspaceId);
    if (pendingMatch !== undefined) return pendingMatch.slug;
  }
  if (serverLastWorkspaceId !== null && serverLastWorkspaceId !== undefined) {
    const serverMatch = workspaces.find((w) => w.id === serverLastWorkspaceId);
    if (serverMatch !== undefined) return serverMatch.slug;
  }
  if (cached !== null) {
    const cachedMatch = workspaces.find((w) => w.id === cached.workspaceId);
    if (cachedMatch !== undefined) return cachedMatch.slug;
  }
  return findPersonalSlug(workspaces);
}
