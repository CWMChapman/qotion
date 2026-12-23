// Slash commands that insert a database view. Plain TS: the editor host supplies block insertion and the
// linked-database picker, so this module needs no BlockNote types and no React.
import type { CollectionBundle, CollectionId, PageId, ViewConfigInput, ViewId, ViewType } from "@tn/core/contracts";
import { activeWorkspace, navigate, pagePath } from "../../../../common/routing/index.ts";
import { databaseActions } from "../../../database/index.ts";

export interface DatabaseBlockProps {
  databaseId: CollectionId;
  viewId: ViewId;
}

/** What a slash command needs from the editor that runs it. */
export interface DatabaseSlashHost {
  /** The page the editor is showing; new databases are children of it. */
  pageId: PageId;
  /** Workspace route params (`{ n, slug }`); falls back to the active URL when omitted. */
  workspace?: { n: string; slug: string };
  /** Insert a `databaseView` block: in place of an empty cursor paragraph, otherwise after the cursor block. */
  insertDatabaseBlock(props: DatabaseBlockProps): void;
  /** Ask the user to pick an existing database; resolves to null when they cancel. */
  pickCollection(): Promise<CollectionId | null>;
  /** Open the `[[` page picker or the `@` menu at the caret; without it the menu has no link or mention items. */
  openMenu?(trigger: "[[" | "@"): void;
  /** Put the caret in the title of the database block inserted last. */
  focusDatabaseTitle?(): void;
  /** Create a child page of this page and open it; without it the menu has no "Page" item. */
  createSubPage?(): Promise<void>;
  /** Link a new full-page database from this page, before it is opened and the editor goes away. */
  onFullPageCreated?(id: CollectionId): void;
}

export interface DatabaseSlashItem {
  /** The text typed after `/`. */
  trigger: string;
  title: string;
  subtext: string;
  run(host: DatabaseSlashHost): Promise<void>;
}

const SEED_ROWS = 3;

/** As Notion, a new inline table has a Tags column next to Name. Returns the columns to show. */
async function addTags(bundle: CollectionBundle): Promise<ViewConfigInput> {
  const tags = await databaseActions.createProperty(bundle.collection.id, { name: "Tags", type: "multi_select" });
  return { visible: [...bundle.properties.map((p) => p.def.id), tags] };
}

/** A new inline database with one view of `type`; a table also starts with Tags and blank rows. */
async function insertOwn(host: DatabaseSlashHost, type: ViewType, name: string): Promise<void> {
  const bundle = await databaseActions.createCollection({ parent: { type: "page", pageId: host.pageId }, inline: true });
  const collectionId = bundle.collection.id;
  let viewId = bundle.views[0]?.config.id;
  if (viewId === undefined) throw new Error("the new database has no view");
  // A failure from here on (the store has already said so) still inserts the block with what there is:
  // without a block the new database could not be reached.
  const config = type === "table" ? await addTags(bundle).catch(() => undefined) : undefined;
  // The view is made anew rather than edited: a queued edit would race the block's first load.
  if (type !== "table" || config !== undefined) {
    const firstId = viewId;
    viewId = await databaseActions.createView(collectionId, { name, type, ...(config === undefined ? {} : { config }) }).then(
      (created) => {
        databaseActions.deleteView(firstId);
        return created;
      },
      () => firstId,
    );
  }
  host.insertDatabaseBlock({ databaseId: collectionId, viewId });
  host.focusDatabaseTitle?.();
  // After the block, which shows each row as the store gets it: the slash command does not wait for them.
  // One at a time, to keep their positions apart.
  for (let i = 0; type === "table" && i < SEED_ROWS; i += 1) {
    await databaseActions.createRow({ collectionId, viewId }).catch(() => undefined);
  }
}

/** A view over an existing database, hosted on this page; the source database keeps its own views. */
async function insertLinked(host: DatabaseSlashHost): Promise<void> {
  const collectionId = await host.pickCollection();
  if (collectionId === null) return;
  const viewId = await databaseActions.createView(collectionId, { name: "Linked view", type: "table", hostPageId: host.pageId });
  host.insertDatabaseBlock({ databaseId: collectionId, viewId });
}

/** A full-page database under this page, then open it. */
async function createFullPage(host: DatabaseSlashHost): Promise<void> {
  const bundle = await databaseActions.createCollection({ parent: { type: "page", pageId: host.pageId }, inline: false });
  const ws = host.workspace ?? activeWorkspace();
  if (ws === null) throw new Error("no active workspace");
  host.onFullPageCreated?.(bundle.collection.id);
  navigate(pagePath(ws, bundle.collection.id));
}

export const databaseSlashItems: readonly DatabaseSlashItem[] = [
  { trigger: "inline", title: "Database – inline", subtext: "Inline database with a table view", run: (host) => insertOwn(host, "table", "Table") },
  { trigger: "database", title: "Database – full page", subtext: "Full-page database", run: createFullPage },
  { trigger: "linked", title: "Linked view of data source", subtext: "Linked database: show an existing one here", run: insertLinked },
  ...(["table", "board", "list", "calendar"] as const).map((type) => {
    const name = `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
    return {
      trigger: type,
      title: `${name} view`,
      subtext: `Inline database with a ${type} view`,
      run: (host: DatabaseSlashHost) => insertOwn(host, type, name),
    };
  }),
];
