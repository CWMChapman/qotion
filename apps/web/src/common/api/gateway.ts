import { PageCover, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { z } from "zod";
import type { OutboxItem } from "../offline/db.ts";
import { OFFLINE_UNSUPPORTED, OfflineError } from "../offline/errors.ts";
import { enqueue as defaultEnqueue, replaceQueued as defaultReplaceQueued } from "../offline/outbox.ts";
import type { ApiClient, ResponseSchema } from "./client.ts";
import { ApiError } from "./errors.ts";
import { randomUuid } from "../id/randomUuid.ts";

export type MutationOp = {
  kind: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body: unknown;
  account: number;
  userId: UserId;
  workspaceId?: WorkspaceId;
  ifMatch?: number;
  clientMutationId?: string;
  keepalive?: boolean;
};

export interface QueuedOffline {
  status: "queued";
  clientMutationId: string;
}

export interface Gateway {
  mutate<T>(op: MutationOp, schema: ResponseSchema<T>): Promise<T | QueuedOffline>;
}

export interface GatewayOptions {
  enqueue?: (item: OutboxItem) => Promise<number>;
  replaceQueued?: typeof defaultReplaceQueued;
  now?: () => string;
}

const ROW_PATCH_PATH = /^\/api\/v1\/workspaces\/([^/?#]+)\/rows\/([^/?#]+)$/;
const queueableKinds = new Set<string>();
const PAGE_PATH = /^\/api\/v1\/workspaces\/([^/?#]+)\/pages\/([^/?#]+)$/;
const TitleOnly = z.strictObject({ title: z.string() });
const CoverOnly = z.strictObject({ cover: PageCover.nullable() });
/** The outbox kind of a queued cover write, whichever feature made it. */
const COVER_KIND = "page.cover";

/** Registers a mutation kind that may be queued offline when the network is unavailable. */
export function registerQueueableKind(kind: string): void {
  queueableKinds.add(kind);
}

/** True when `value` is a queued-offline acknowledgement returned by `gateway.mutate`. */
export function isQueuedOffline(value: unknown): value is QueuedOffline {
  if (typeof value !== "object" || value === null) return false;
  if (!("status" in value) || value.status !== "queued") return false;
  return "clientMutationId" in value && typeof value.clientMutationId === "string";
}

/**
 * Narrows a mutation result for online-only writes that must get a server answer: a queued
 * acknowledgement means the call cannot proceed offline, so it fails like any other offline write.
 */
export async function requireOnline<T>(result: Promise<T | QueuedOffline> | T | QueuedOffline): Promise<T> {
  const value = await result;
  if (isQueuedOffline(value)) throw new OfflineError(OFFLINE_UNSUPPORTED);
  return value;
}

/** True only for registered row-patch operations targeting a workspace row. */
export function isRowPatchOp(op: MutationOp): boolean {
  if (!queueableKinds.has(op.kind) || op.method !== "PATCH" || op.workspaceId === undefined) return false;
  const match = ROW_PATCH_PATH.exec(op.path);
  return match?.[1] === op.workspaceId;
}

/** A title-only page rename: the one page write that may wait in the outbox. */
function isTitlePatchOp(op: MutationOp): boolean {
  if (op.kind !== "page.title" || op.method !== "PATCH" || op.workspaceId === undefined) return false;
  return PAGE_PATH.exec(op.path)?.[1] === op.workspaceId && TitleOnly.safeParse(op.body).success;
}

/** A cover-only page write: a field of its own where the last write wins, so it may wait in the outbox. */
function isCoverPatchOp(op: MutationOp): boolean {
  if (op.method !== "PATCH" || op.workspaceId === undefined) return false;
  return PAGE_PATH.exec(op.path)?.[1] === op.workspaceId && CoverOnly.safeParse(op.body).success;
}

function isNavigatorOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof ApiError && (err.code === "NETWORK" || err.status === 0));
}

async function queueOrThrow(
  op: MutationOp,
  clientMutationId: string,
  deps: Required<GatewayOptions>,
): Promise<QueuedOffline> {
  const title = isTitlePatchOp(op);
  const cover = isCoverPatchOp(op);
  if ((!title && !cover && !isRowPatchOp(op)) || op.workspaceId === undefined) {
    throw new OfflineError(OFFLINE_UNSUPPORTED);
  }
  const item: OutboxItem = {
    v: 1,
    userId: op.userId,
    workspaceId: op.workspaceId,
    accountIndex: op.account,
    clientMutationId,
    kind: cover ? COVER_KIND : op.kind,
    method: "PATCH",
    path: op.path,
    body: op.body,
    // The version the user edited from: a replay over a newer write is refused, not applied silently.
    baseVersion: op.ifMatch ?? null,
    createdAt: deps.now(),
  };
  // Only the newest queued rename or cover of a page matters.
  if (title || cover) await deps.replaceQueued(item);
  else await deps.enqueue(item);
  return { status: "queued", clientMutationId };
}

/** Creates the mutation gateway, queuing offline row patches, page renames and cover changes, and rejecting other offline writes. */
export function createGateway(client: ApiClient, opts: GatewayOptions = {}): Gateway {
  const deps: Required<GatewayOptions> = {
    enqueue: opts.enqueue ?? defaultEnqueue,
    replaceQueued: opts.replaceQueued ?? defaultReplaceQueued,
    now: opts.now ?? (() => new Date().toISOString()),
  };

  return {
    async mutate<T>(op: MutationOp, schema: ResponseSchema<T>): Promise<T | QueuedOffline> {
      const clientMutationId = op.clientMutationId ?? randomUuid();
      if (isNavigatorOffline()) return queueOrThrow(op, clientMutationId, deps);
      try {
        return await client.send(op.method, op.path, op.body, schema, {
          account: op.account,
          userId: op.userId,
          clientMutationId,
          ifMatch: op.ifMatch,
          ...(op.keepalive === true ? { keepalive: true } : {}),
        });
      } catch (err) {
        if (isNetworkFailure(err)) return queueOrThrow(op, clientMutationId, deps);
        throw err;
      }
    },
  };
}
