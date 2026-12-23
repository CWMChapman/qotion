// Duplicating a block that holds a page's own inline database copies the database too (as in Notion): the new
// block never shares data with the original. Linked views of a database stay linked.
import { CollectionId, ViewId } from "@tn/core/contracts";
import { createContext } from "react";
import { toastStore } from "../../common/ui/toast.ts";
import { databaseActions, databaseSelectors, databaseStore } from "../database/index.ts";

export interface CopyableBlock {
  type: string;
  props: object;
  children: CopyableBlock[];
}

/** The page the editor shows: only its own inline databases are copied. */
export const HostPageContext = createContext<string | undefined>(undefined);

export function holdsDatabase(block: CopyableBlock): boolean {
  return block.type === "databaseView" || block.children.some(holdsDatabase);
}

type Props = { databaseId: string; viewId: string };
type Bundle = NonNullable<ReturnType<typeof databaseSelectors.bundle>>;

const propsOf = (block: CopyableBlock): Props => ({
  databaseId: "databaseId" in block.props ? String(block.props.databaseId) : "",
  viewId: "viewId" in block.props ? String(block.props.viewId) : "",
});

/** The database's own views (not linked ones), in tab order. */
function ownViews(id: CollectionId): ViewId[] {
  const views = databaseSelectors.bundle(databaseStore.getState(), id)?.views ?? [];
  return views.filter((v) => v.hostPageId === null).map((v) => v.config.id);
}

/** The props for the copy of one database block; null when its database could not be copied. */
async function copyProps(block: CopyableBlock, pageId: string): Promise<Props | null> {
  const props = propsOf(block);
  const id = CollectionId.safeParse(props.databaseId);
  if (!id.success) return props;
  const view = ViewId.safeParse(props.viewId);
  const viewId = view.success ? view.data : undefined;
  const source = await readBundle(id.data, viewId);
  // Trashed, gone or no access: there is no data to share, the copy shows what the original shows.
  if (source === "not_found") return props;
  // Not loaded (offline, server error): it may be the page's own database, so never share it.
  if (source === "failed") {
    if (navigator.onLine) toastStore.show({ message: "Couldn’t load the database, so it wasn’t duplicated. Try again." });
    return null;
  }
  if (!isOwnBlock(source, pageId, viewId)) return props;
  const index = viewId === undefined ? -1 : ownViews(id.data).indexOf(viewId);
  const copy = await databaseActions.duplicateCollection(id.data, { forBlock: true });
  if (copy === null) return null;
  return { databaseId: copy, viewId: ownViews(copy)[index] ?? ownViews(copy)[0] ?? "" };
}

async function readBundle(id: CollectionId, viewId: ViewId | undefined): Promise<Bundle | "not_found" | "failed"> {
  const read = (): Bundle | undefined => databaseSelectors.bundle(databaseStore.getState(), id);
  const cached = read();
  if (cached !== undefined) return cached;
  const status = await databaseActions.loadCollection(id, viewId === undefined ? undefined : { viewId });
  return read() ?? (status === "not_found" ? "not_found" : "failed");
}

/** The page's own inline database, shown through one of its own views: a linked view stays a link. */
function isOwnBlock({ collection, views }: Bundle, pageId: string, viewId: ViewId | undefined): boolean {
  const linked = views.some((v) => v.config.id === viewId && v.hostPageId !== null);
  return collection.isInline && collection.parentPageId === pageId && !linked;
}

/** `blocks` with each owned database copied; null when a copy failed (the database store has said why). */
export async function withCopiedDatabases<B extends CopyableBlock>(pageId: string, blocks: B[]): Promise<B[] | null> {
  const out: B[] = [];
  for (const block of blocks) {
    const children = await withCopiedDatabases(pageId, block.children);
    if (children === null) return null;
    const props = block.type === "databaseView" ? await copyProps(block, pageId) : block.props;
    if (props === null) {
      if (!navigator.onLine) toastStore.show({ message: "You’re offline. Duplicating a database needs a connection." });
      return null;
    }
    out.push({ ...block, props, children });
  }
  return out;
}
