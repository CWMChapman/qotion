import type { PageId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";

export type PagesAccessChangedHandler = (pageIds: readonly PageId[]) => Promise<void> | void;

export type PageRestoredHandler = (ctx: ServiceCtx, pageId: PageId) => Promise<void>;

export type PagesHooksDeps = {
  /** A handler failed after the write committed; report it, never fail the request over it. */
  reportError: (err: unknown) => void;
};

export type PagesHooks = {
  /** Registered by `app.ts` (the collab layer re-checks open documents). Handlers run in registration order. */
  onPagesAccessChanged(fn: PagesAccessChangedHandler): void;
  /** Called by the service and the purge job only after the committing write has resolved. */
  emitPagesAccessChanged(pageIds: readonly PageId[]): Promise<void>;
  /** A person (not a job) restored `pageId` from Trash. */
  onPageRestored(fn: PageRestoredHandler): void;
  emitPageRestored(ctx: ServiceCtx, pageId: PageId): Promise<void>;
};

/**
 * Who may see which pages changed (move, trash, restore, delete, purge). `pageIds` is the full affected
 * subtree. A factory, not a module-level list: a second app instance must not share handlers.
 */
export function createPagesHooks(deps: PagesHooksDeps): PagesHooks {
  const handlers: PagesAccessChangedHandler[] = [];
  const restored: PageRestoredHandler[] = [];
  return {
    onPageRestored(fn) {
      restored.push(fn);
    },
    async emitPageRestored(ctx, pageId) {
      for (const handler of restored) {
        try {
          await handler(ctx, pageId);
        } catch (err) {
          deps.reportError(err);
        }
      }
    },
    onPagesAccessChanged(fn) {
      handlers.push(fn);
    },
    async emitPagesAccessChanged(pageIds) {
      if (pageIds.length === 0) return;
      for (const handler of handlers) {
        try {
          await handler(pageIds);
        } catch (err) {
          deps.reportError(err);
        }
      }
    },
  };
}
