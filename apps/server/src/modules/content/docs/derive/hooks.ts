import type { DocBlock, PageId, WorkspaceId } from "@tn/core/contracts";
import type { WriteTx } from "../../../../db/tx.ts";

export type BodyDerivedPayload = {
  workspaceId: WorkspaceId;
  pageId: PageId;
  blocks: readonly DocBlock[];
  /** Ids of blocks that are new or edited in this derive; absent when the producer cannot tell. */
  changedBlockIds?: ReadonlySet<string>;
};

export type BodyDerivedHandler = (tx: WriteTx, payload: BodyDerivedPayload) => Promise<void> | void;

export type DeriveHooks = {
  /** Registered by `app.ts` or downstream consumers; runs inside the derive transaction so throws roll back. */
  onBodyDerived(fn: BodyDerivedHandler): void;
  emitBodyDerived(tx: WriteTx, payload: BodyDerivedPayload): Promise<void>;
};

/**
 * Per-instance registry for post-derive hooks (same-transaction). A factory, not a module-level list,
 * so multiple app instances or tests do not share handlers.
 */
export function createDeriveHooks(): DeriveHooks {
  const handlers: BodyDerivedHandler[] = [];
  return {
    onBodyDerived(fn) {
      handlers.push(fn);
    },
    async emitBodyDerived(tx, payload) {
      for (const handler of handlers) {
        await handler(tx, payload);
      }
    },
  };
}
