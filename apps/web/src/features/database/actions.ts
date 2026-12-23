// Store action types, the context the action modules share, and the property write actions (queued
// whole-document writes with rollback). View writes are in viewActions.ts.
import {
  type FileItem,
  type CollectionBundle,
  type CollectionId,
  type CollectionListItem,
  type CreateCollectionBody,
  MAX_OPTIONS,
  type PageCover,
  type PageId,
  PropertyDef,
  type Property,
  type PropertyId,
  type PropertyType,
  type RowId,
  type RowProps,
  type SelectOption,
  type StatusGroup,
  type UserId,
  type View,
  type ViewConfig,
  type ViewConfigInput,
  type ViewConfigParsed,
  type ViewType,
  type ViewId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { type QuickFilterState } from "@tn/core/domain";
import { ApiError } from "../../common/api/index.ts";
import type { ApiScope, DatabaseApi, PropertyDoc, WriteCall } from "./api.ts";
import { type DbState, type Effect, type LoadStatus, type ServerEventMessage, omit, upsertProperty } from "./events.ts";
import type { DbRef } from "./selectors.ts";
import { type WriteQueue, createWriteQueue } from "./write-queue.ts";

/** The visible neighbours of the drop gap: the server places after `afterRowId`, else before `beforeRowId`. */
export interface RowAnchors {
  afterRowId: RowId | null;
  beforeRowId: RowId | null;
}
export interface MoveRowRequest extends RowAnchors {
  props?: RowProps;
}
export interface MoveRowOptions {
  /** Runs when the move is undone, so a change made with it (a cleared sort) is one undo step. */
  alsoUndo?: () => void;
}

export interface DatabaseActions {
  bind(scope: { userId: UserId; workspaceId: WorkspaceId } | null): void;
  accountLost(userId: UserId): void;
  loadCollection(id: CollectionId, opts?: { viewId?: ViewId }): Promise<LoadStatus>;
  listCollections(q?: { q?: string; limit?: number }): Promise<readonly CollectionListItem[]>;
  createCollection(input: CreateCollectionBody): Promise<CollectionBundle>;
  /** `forBlock`: the copy is for a new block of its host page. */
  duplicateCollection(id: CollectionId, opts?: { forBlock?: boolean }): Promise<CollectionId | null>;
  trashCollection(id: CollectionId): Promise<boolean>;
  restoreCollection(id: CollectionId): Promise<boolean>;
  /** `templateId`: absent = the default template of the view, `null` = Empty. */
  createRow(ref: DbRef, input?: { props?: RowProps; afterRowId?: RowId | null; templateId?: PageId | null }): Promise<RowId>;
  loadTemplates(id: CollectionId): Promise<void>;
  createTemplate(id: CollectionId): Promise<PageId | null>;
  duplicateTemplate(id: CollectionId, templateId: PageId): Promise<void>;
  deleteTemplate(id: CollectionId, templateId: PageId): Promise<void>;
  /** Reorder: `index` is the template's new place in the list. */
  moveTemplate(id: CollectionId, templateId: PageId, index: number): Promise<void>;
  setDefaultTemplate(ref: DbRef, templateId: PageId | null, scope: "view" | "all"): Promise<void>;
  /** Read a template's values for its page. */
  showTemplateRow(rowId: RowId, collectionId: CollectionId): Promise<void>;
  patchRow(rowId: RowId, props: RowProps): void;
  /** Drop a row between two others (and set the values the drop changes); optimistic, undoable, online only. */
  moveRow(rowId: RowId, request: MoveRowRequest, opts?: MoveRowOptions): void;
  /** Read a row again, e.g. when its peek or page closes. */
  refreshRow(rowId: RowId): void;
  setDescriptionHidden(id: CollectionId, hidden: boolean): void;
  /** A row's page cover; optimistic. Rejects when the server refuses (the old cover is back by then). */
  setRowCover(rowId: RowId, cover: PageCover | null): Promise<void>;
  /** A row's page icon; optimistic. Rejects when the server refuses. */
  setRowIcon(rowId: RowId, icon: string | null): Promise<void>;
  /** Stores a file on the row's page, to be named by a files property. Rejects when it cannot. */
  uploadRowFile(rowId: RowId, file: File): Promise<FileItem>;
  duplicateRow(rowId: RowId): Promise<RowId | null>;
  trashRow(rowId: RowId): void;
  restoreRow(rowId: RowId, collectionId: CollectionId): Promise<boolean>;
  /** Read a row that is already in Trash, so its page can show its properties. */
  showTrashedRow(rowId: RowId, collectionId: CollectionId): Promise<void>;
  createProperty(id: CollectionId, input: { name: string; type: PropertyType; config?: PropertyDef["config"] }): Promise<PropertyId>;
  updateProperty(id: PropertyId, next: Pick<PropertyDef, "name" | "type" | "config">): Promise<void>;
  /** Resolves false when the server refused the delete (the property is back in the store by then). */
  deleteProperty(id: PropertyId): Promise<boolean>;
  /** Moves a property after `afterPropertyId` (null = first) in the database's own order; optimistic, online only. */
  moveProperty(id: PropertyId, afterPropertyId: PropertyId | null): Promise<void>;
  createView(id: CollectionId, input: { name: string; type: ViewType; hostPageId?: PageId | null; config?: ViewConfigInput }): Promise<ViewId>;
  updateView(id: ViewId, change: (c: ViewConfigParsed) => ViewConfigParsed): void;
  moveView(id: ViewId, afterViewId: ViewId | null): Promise<void>;
  duplicateView(id: ViewId): Promise<ViewId | null>;
  deleteView(id: ViewId): void;
  setSearch(viewId: ViewId, q: string): void;
  setQuick(viewId: ViewId, state: QuickFilterState): void;
  dismissNotice(id: string): void;
  applyEvent(e: ServerEventMessage): void;
  onReset(): void;
}

export interface DatabaseStoreDeps {
  api: DatabaseApi;
  accountIndex(userId: UserId): number | null;
  newId(): string;
}

/** What the action modules share: state access, scope, the write queues and the "before" snapshots for rollback. */
export interface Ctx {
  deps: DatabaseStoreDeps;
  get(): DbState;
  update(fn: (s: DbState) => DbState): void;
  epoch(): number;
  scope(): ApiScope;
  write(): WriteCall;
  fail(what: string, error: unknown): void;
  run(effects: Effect[]): void;
  viewQueues: Map<ViewId, WriteQueue<ViewConfig>>;
  propQueues: Map<PropertyId, WriteQueue<PropertyDoc>>;
  snapshots: Map<string, View | Property>;
  hints: Map<CollectionId, ViewId>;
  /** Rows to read again once their pending write settles. */
  deferredReads: Set<RowId>;
}


export const noPending = (s: DbState, cmid: string): DbState => ({ ...s, pending: omit(s.pending, new Set([cmid])) });
export const withPending = (s: DbState, cmid: string, p: DbState["pending"][string]): DbState => ({ ...s, pending: { ...s.pending, [cmid]: p } });

function propertyOf(s: DbState, id: PropertyId): Property | undefined {
  return Object.values(s.properties).flat().find((p) => p.def.id === id);
}

/** Options (and their status groups) that a type change added on the server. */
interface Added {
  options: SelectOption[];
  groups: StatusGroup[];
}
interface TypeChange {
  type: PropertyType;
  added?: Added;
}
// The type change in flight per queue, and the documents queued meanwhile: they were built without its options.
const typeChanges = new WeakMap<WriteQueue<PropertyDoc>, TypeChange>();
const queuedBlind = new WeakMap<PropertyDoc, TypeChange>();

const configOf = (id: PropertyId, doc: PropertyDoc): PropertyDef["config"] => PropertyDef.parse({ v: 1, id, ...doc }).config;

function addedOptions(sent: PropertyDef["config"], server: PropertyDef): Added {
  const had = new Set<string>("options" in sent ? sent.options.map((o) => o.id) : []);
  return {
    options: "options" in server.config ? server.config.options.filter((o) => !had.has(o.id)) : [],
    groups: "groups" in server.config ? server.config.groups : [],
  };
}

/** `config` plus the added options it does not have yet (union by id, status groups too). */
function withAdded(config: PropertyDef["config"], added: Added): PropertyDef["config"] {
  if (!("options" in config)) return config;
  const have = new Set<string>(config.options.map((o) => o.id));
  const fresh = added.options.filter((o) => !have.has(o.id)).slice(0, MAX_OPTIONS - config.options.length);
  const options = [...config.options, ...fresh];
  if (!("groups" in config)) return { ...config, options };
  const freshIds = new Set<string>(fresh.map((o) => o.id));
  const groups = config.groups.map((g) => {
    const from = added.groups.find((a) => a.id === g.id)?.optionIds ?? [];
    return { ...g, optionIds: [...g.optionIds, ...from.filter((x) => freshIds.has(x))] };
  });
  return { ...config, options, groups };
}

/** A document queued during a type change gets the options that change added before it is sent. */
function withMissed(id: PropertyId, doc: PropertyDoc): PropertyDoc {
  const missed = queuedBlind.get(doc);
  if (missed?.added === undefined || missed.type !== doc.type) return doc;
  return { ...doc, config: withAdded(configOf(id, doc), missed.added) };
}

async function sendProperty(c: Ctx, id: PropertyId, send: { doc: PropertyDoc; chained: number | undefined }): Promise<number> {
  const ifMatch = send.chained ?? propertyOf(c.get(), id)?.version ?? 0;
  const before = c.snapshots.get(`prop:${id}`);
  const typeChanged = before !== undefined && "def" in before && before.def.type !== send.doc.type;
  const doc = withMissed(id, send.doc);
  const queue = c.propQueues.get(id);
  const change: TypeChange | undefined = typeChanged ? { type: doc.type } : undefined;
  if (queue !== undefined && change !== undefined) typeChanges.set(queue, change);
  const { property, convertedRows } = await c.deps.api.putProperty(c.write(), id, { doc, ifMatch }).finally(() => {
    if (queue !== undefined) typeChanges.delete(queue);
  });
  const added = addedOptions(configOf(id, doc), property.def);
  if (change !== undefined) change.added = added;
  c.update((s) => {
    const cur = propertyOf(s, id);
    if (cur === undefined) return s;
    // A type change can add options on the server. They are merged in, so newer local edits survive.
    const adopt = (typeChanged || convertedRows > 0) && cur.def.type === property.def.type;
    const def = adopt ? PropertyDef.parse({ ...cur.def, config: withAdded(cur.def.config, added) }) : cur.def;
    return upsertProperty(s, { ...cur, def, version: property.version });
  });
  if (convertedRows > 0) c.run([{ type: "allRows", collectionId: property.collectionId }]);
  return property.version;
}

async function updateProperty(c: Ctx, id: PropertyId, next: Pick<PropertyDef, "name" | "type" | "config">): Promise<void> {
  const cur = propertyOf(c.get(), id);
  const def = PropertyDef.safeParse({ ...cur?.def, ...next });
  if (cur === undefined || !def.success) return;
  if (!c.snapshots.has(`prop:${id}`)) c.snapshots.set(`prop:${id}`, cur);
  c.update((s) => upsertProperty(s, { ...cur, def: def.data }));
  const found = c.propQueues.get(id);
  const queue = found ?? createWriteQueue<PropertyDoc>({ debounceMs: 0, send: (doc, chained) => sendProperty(c, id, { doc, chained }) });
  c.propQueues.set(id, queue);
  const change = typeChanges.get(queue);
  if (change !== undefined) queuedBlind.set(next, change);
  try {
    await queue.write(next);
    c.snapshots.delete(`prop:${id}`);
  } catch (error) {
    const before = c.snapshots.get(`prop:${id}`);
    if (before !== undefined && "def" in before) {
      c.snapshots.delete(`prop:${id}`);
      c.update((s) => upsertProperty(s, before));
      c.fail("Saving the property", error);
      if (error instanceof ApiError && error.code === "STALE_VERSION") c.run([{ type: "bundle", collectionId: cur.collectionId }]);
    }
    throw error;
  }
}

export function propertyActions(c: Ctx): Pick<DatabaseActions, "createProperty" | "updateProperty" | "deleteProperty"> {
  return {
    async createProperty(id, input) {
      const { property } = await c.deps.api.createProperty(c.write(), id, input).catch((error: unknown) => {
        c.fail("Adding the property", error);
        throw error;
      });
      c.update((s) => upsertProperty(s, property));
      return property.def.id;
    },
    updateProperty: (id, next) => updateProperty(c, id, next),
    deleteProperty(id) {
      const before = propertyOf(c.get(), id);
      if (before === undefined) return Promise.resolve(false);
      c.update((s) => ({ ...s, properties: { ...s.properties, [before.collectionId]: (s.properties[before.collectionId] ?? []).filter((p) => p.def.id !== id) } }));
      return c.deps.api.deleteProperty(c.write(), id).then(
        () => true,
        (error: unknown) => {
          c.update((s) => upsertProperty(s, before));
          c.fail("Deleting the property", error);
          return false;
        },
      );
    },
  };
}
