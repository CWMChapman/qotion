import * as Y from "yjs";
import { DeriveBlocksPayload, PageId } from "@tn/core/contracts";
import { scoped, scopedRead } from "../../../../db/scoped.ts";
import { runInTx } from "../../../../db/tx.ts";
import { CollabDenied } from "../collab/denied.ts";
import { MAX_DOC_BYTES } from "../collab/limits.ts";
import type { CollabDeps } from "../collab/types.ts";
import { upsertEditors } from "../editors/repo.ts";
import type { EditorTracker } from "../editors/tracker.ts";
import { DOC_MIGRATIONS, runDocMigrations, type DocMigrationRegistry } from "../migrate/runner.ts";
import { lockDoc, readDoc, writeDoc } from "./repo.ts";

export type StoreDeps = Pick<CollabDeps, "db" | "pagesPort" | "jobs" | "now"> & {
  /** Defaults to the real registry (empty at schema v1). */
  migrations?: DocMigrationRegistry;
  /** Called after a save left the stored doc above the size cap. */
  onTooLarge?: (pageId: PageId) => void;
  /** Optional editor tracker; drained inside the store tx to record `page_editors`. */
  tracker?: EditorTracker;
};

export type DocStore = {
  /** The bytes to load into the Hocuspocus document; refuses when the page or its `page_docs` row does not exist. */
  load(documentName: string): Promise<Uint8Array>;
  /** Merges `doc` into the stored state and queues the derive job, in one transaction. */
  store(documentName: string, doc: Y.Doc): Promise<void>;
};

export function createStore(deps: StoreDeps): DocStore {
  const migrations = deps.migrations ?? DOC_MIGRATIONS;

  async function load(documentName: string): Promise<Uint8Array> {
    const parsed = PageId.safeParse(documentName);
    if (!parsed.success) throw new CollabDenied();
    const pageId = parsed.data;
    const page = await deps.pagesPort.getFacts(pageId);
    if (page === null) throw new CollabDenied();
    const row = await readDoc(scopedRead(deps.db.orm, page.workspaceId), pageId);
    if (row === null) throw new CollabDenied();
    if (row.schemaVersion >= migrations.target) return row.ydoc;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, row.ydoc);
    await runDocMigrations(deps, { workspaceId: page.workspaceId, pageId, doc, registry: migrations });
    return Y.encodeStateAsUpdate(doc);
  }

  async function store(documentName: string, doc: Y.Doc): Promise<void> {
    const parsed = PageId.safeParse(documentName);
    if (!parsed.success) return;
    const pageId = parsed.data;
    // A page deleted while its doc was open has nothing left to save into.
    const page = await deps.pagesPort.getFacts(pageId);
    if (page === null) return;
    const size = await runInTx(deps.db.pool, async (tx) => {
      const s = scoped(tx, page.workspaceId);
      const row = await lockDoc(s, pageId);
      if (row === null) return null;
      const now = deps.now();
      const merged = Y.mergeUpdates([row.ydoc, Y.encodeStateAsUpdate(doc)]);
      await writeDoc(s, pageId, { ydoc: merged, at: now });
      const userIds = deps.tracker?.drain(pageId) ?? [];
      if (userIds.length > 0) {
        await upsertEditors(s, { pageId, userIds, now });
      }
      await deps.jobs.enqueue(tx, "derive-blocks", DeriveBlocksPayload.parse({ v: 1, workspaceId: page.workspaceId, pageId }), {
        singletonKey: pageId,
      });
      return merged.byteLength;
    });
    if (size !== null && size > MAX_DOC_BYTES) deps.onTooLarge?.(pageId);
  }

  return { load, store };
}
