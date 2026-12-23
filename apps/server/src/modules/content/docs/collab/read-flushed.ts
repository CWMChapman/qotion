import type { Hocuspocus } from "@hocuspocus/server";
import type { PageId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as Y from "yjs";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { scopedRead } from "../../../../db/scoped.ts";
import { readDoc } from "../store/repo.ts";
import { flushDocuments } from "./flush.ts";
import type { CollabContext } from "./types.ts";

export type FlushedDocReaderDeps = {
  db: { orm: NodePgDatabase };
  hocuspocus: Hocuspocus<CollabContext>;
};

export type FlushedDocReader = {
  /**
   * The page body as it is on screen now: pending edits are persisted first, then `page_docs` is decoded.
   * Null when the page has no `page_docs` row. Does no permission check: the caller must have read the page's
   * facts for `ctx` first. Never call it inside a transaction (it waits on the Hocuspocus store).
   */
  readYDocFlushed(ctx: ServiceCtx, pageId: PageId): Promise<Y.Doc | null>;
};

export function createFlushedDocReader(deps: FlushedDocReaderDeps): FlushedDocReader {
  return {
    async readYDocFlushed(ctx, pageId) {
      await flushDocuments(deps.hocuspocus, [pageId]);
      const row = await readDoc(scopedRead(deps.db.orm, ctx.workspaceId), pageId);
      if (row === null) return null;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, row.ydoc);
      return doc;
    },
  };
}
