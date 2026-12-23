// Database writes the sidebar offers on its rows, all through the database feature's index.
import { CollectionId, type PageId, type RowId, type ViewId } from "@tn/core/contracts";
import { databaseActions } from "../database/index.ts";
import { reportError } from "./errors.ts";
import { sidebarActions, sidebarStore } from "./store.ts";

async function withCollection<T>(pageId: PageId, run: (id: CollectionId) => Promise<T> | T): Promise<T | null> {
  try {
    const id = CollectionId.parse(pageId);
    await databaseActions.loadCollection(id);
    const result = await run(id);
    await sidebarActions.loadCollectionViews(pageId);
    return result;
  } catch (err) {
    reportError(err);
    return null;
  }
}

/** Adds a row to the database and returns its id, for opening in a peek. */
export function addRow(pageId: PageId): Promise<RowId | null> {
  return withCollection(pageId, async (collectionId) => {
    await sidebarActions.loadCollectionViews(pageId);
    const view = sidebarStore.getState().viewsByPage[pageId]?.[0];
    if (view === undefined) return null;
    return databaseActions.createRow({ collectionId, viewId: view.id });
  });
}

export async function renameView(pageId: PageId, viewId: ViewId, name: string): Promise<void> {
  await withCollection(pageId, () => databaseActions.updateView(viewId, (config) => ({ ...config, name })));
}

export function duplicateView(pageId: PageId, viewId: ViewId): Promise<ViewId | null> {
  return withCollection(pageId, () => databaseActions.duplicateView(viewId));
}

export async function deleteView(pageId: PageId, viewId: ViewId): Promise<void> {
  await withCollection(pageId, () => databaseActions.deleteView(viewId));
}
