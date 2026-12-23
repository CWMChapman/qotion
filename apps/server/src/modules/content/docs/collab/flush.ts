import type { Hocuspocus } from "@hocuspocus/server";
import type { PageId } from "@tn/core/contracts";
import type { CollabContext } from "./types.ts";

/**
 * Persists the edits of these pages that the server still holds only in memory (ADR-0004: the store is
 * debounced), so a following read of `page_docs` sees what is on screen. Pages with no open document are skipped.
 */
export async function flushDocuments(hocuspocus: Hocuspocus<CollabContext>, pageIds: readonly PageId[]): Promise<void> {
  await Promise.all(
    pageIds.map(async (pageId) => {
      const document = hocuspocus.documents.get(pageId);
      if (document === undefined) return;
      const id = `onStoreDocument-${document.name}`;
      if (hocuspocus.debouncer.isDebounced(id)) await hocuspocus.debouncer.executeNow(id);
      else await document.saveMutex.waitForUnlock();
    }),
  );
}
