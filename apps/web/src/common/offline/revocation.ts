import { WorkspaceDetail, type UserId } from "@tn/core/contracts";
import type { AccountDirectory } from "../api/accounts.ts";
import { ApiError } from "../api/errors.ts";
import { loadOfflineAccounts, saveOfflineAccounts } from "./accounts.ts";
import { createReadCache } from "./read-cache.ts";
import { wipeWorkspace } from "./wipe.ts";

export interface RevocationTarget {
  userId: UserId;
  workspaceId: string;
}

/** "gone": the server says this workspace is not ours (404). "unknown": no answer, so nothing may change. */
export type ProbeResult = "ok" | "gone" | "unknown";

export interface RevocationHandlerOptions {
  probe: (userId: UserId, workspaceId: string) => Promise<ProbeResult>;
  onGone?: (target: RevocationTarget) => void;
  currentWorkspaces: () => readonly RevocationTarget[] | Promise<readonly RevocationTarget[]>;
  cachedWorkspaces?: () => readonly RevocationTarget[] | Promise<readonly RevocationTarget[]>;
  isOnline?: () => boolean;
}

export interface RevocationHandler {
  onReset(event: { reason: string }): Promise<void>;
  onBoot(): Promise<void>;
}

function defaultIsOnline(): boolean {
  return typeof navigator !== "undefined" ? navigator.onLine : true;
}

async function defaultCachedWorkspaces(): Promise<RevocationTarget[]> {
  const cache = createReadCache();
  const accounts = loadOfflineAccounts();
  const targets: RevocationTarget[] = [];
  for (const account of accounts) {
    const workspaceIds = await cache.cachedWorkspaceIds(account.userId);
    for (const workspaceId of workspaceIds) {
      targets.push({ userId: account.userId, workspaceId });
    }
  }
  return targets;
}

async function probeDistinct(
  targets: readonly RevocationTarget[],
  { probe, onGone }: Pick<RevocationHandlerOptions, "probe" | "onGone">,
): Promise<void> {
  const seen = new Set<string>();
  for (const target of targets) {
    const key = `${target.userId}:${target.workspaceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if ((await probe(target.userId, target.workspaceId)) === "gone") onGone?.(target);
  }
}

export interface ProbeWorkspaceAccessDeps {
  client: {
    get<T>(
      path: string,
      schema: { parse(data: unknown): T },
      opts: { account: number; userId?: UserId },
    ): Promise<T>;
  };
  accounts: Pick<AccountDirectory, "indexFor" | "refresh">;
  hasCached?: (userId: UserId, path: string) => Promise<boolean>;
  wipe?: (userId: UserId, workspaceId: string) => Promise<void>;
  /** Wipe on a 404 even with no cached 200: another tab may already have deleted that cached response. */
  wipeUncached?: boolean;
}

/** Probes `GET /api/v1/workspaces/:workspaceId`; a 404 NOT_FOUND is "gone" and wipes the local copy (idempotent). */
export async function probeWorkspaceAccess(
  userId: UserId,
  workspaceId: string,
  deps: ProbeWorkspaceAccessDeps,
): Promise<ProbeResult> {
  const path = `/api/v1/workspaces/${workspaceId}`;
  const hasCached = deps.hasCached ?? ((uid, p) => createReadCache().has(uid, p));
  const wipe = deps.wipe ?? ((uid, wid) => wipeWorkspace(uid, wid));
  const hadCached = await hasCached(userId, path);
  let account = deps.accounts.indexFor(userId);
  if (account === null) {
    try {
      saveOfflineAccounts(await deps.accounts.refresh());
      account = deps.accounts.indexFor(userId);
    } catch {
      return "unknown";
    }
  }
  if (account === null) return "unknown";
  try {
    await deps.client.get(path, WorkspaceDetail, { account, userId });
    return "ok";
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404 && err.code === "NOT_FOUND")) return "unknown";
    if (hadCached || deps.wipeUncached === true) await wipe(userId, workspaceId);
    return "gone";
  }
}

/** Handles `/ws` `reset{reason:"access_changed"}` and boot-time cached-workspace access probes. */
export function createRevocationHandler(options: RevocationHandlerOptions): RevocationHandler {
  const isOnline = options.isOnline ?? defaultIsOnline;
  const getCached = options.cachedWorkspaces ?? defaultCachedWorkspaces;

  return {
    async onReset(event) {
      if (event.reason !== "access_changed") return;
      const targets = await options.currentWorkspaces();
      await probeDistinct(targets, options);
    },

    async onBoot() {
      if (!isOnline()) return;
      const targets = await getCached();
      await probeDistinct(targets, options);
    },
  };
}
