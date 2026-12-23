// HTTP edge of the database feature. Reads go through the api client; every write is one
// `gateway.mutate` call built here, so the offline layer hooks the gateway and keys on DB_MUTATION_KINDS.
// The mutation id travels only as `op.clientMutationId` (the X-TN-Mutation-Id header); bodies never carry it.
import {
  Collection,
  CollectionBundle,
  type CollectionId,
  type CreateCollectionBody,
  type PatchCollectionBody,
  type PatchRowBody,
  CreateRowResponse,
  DeleteViewResponse,
  DuplicatePageResponse,
  PatchRowResponse,
  type PageCover,
  type PageId,
  PageResponse,
  type PropertyId,
  PropertyResponse,
  PutPropertyResponse,
  RestorePageResponse,
  type RowId,
  type RowProps,
  TrashPageResponse,
  type ViewConfig,
  type ViewConfigInput,
  type ViewId,
  ViewResponse,
  type PropertyType,
} from "@tn/core/contracts";
import { type FetchedRows, ROWS_CAP, base, readsOf, type Reads } from "./apiReads.ts";
import type { ApiHandle, ApiScope, WriteCall } from "./apiTypes.ts";
import { TEMPLATE_MUTATION_KINDS, type TemplatesApi, createTemplatesApi } from "./templatesApi.ts";
import { type MutationOp, api, requireOnline, type QueuedOffline } from "../../common/api/index.ts";

export { ROWS_CAP };
export type { ApiHandle, ApiScope, FetchedRows, WriteCall };

/** Every write kind, one per section 7.3 route plus the page trash route. The offline layer keys its queue on these names. */
export const DB_MUTATION_KINDS = [
  "database.createCollection",
  "database.patchCollection",
  "database.createRow",
  "database.patchRow",
  "database.moveRow",
  "database.createProperty",
  "database.putProperty",
  "database.deleteProperty",
  "database.moveProperty",
  "database.createView",
  "database.putView",
  "database.moveView",
  "database.duplicateView",
  "database.deleteView",
  "database.duplicateRow",
  "database.trashRow",
  "database.restoreRow",
  "database.duplicateCollection",
  "database.trashCollection",
  "database.restoreCollection",
  "database.setRowCover",
  "database.setRowIcon",
  ...TEMPLATE_MUTATION_KINDS,
] as const;
export type DbMutationKind = (typeof DB_MUTATION_KINDS)[number];

export const ROW_PATCH_KIND = "database.patchRow" satisfies DbMutationKind;

export interface PropertyDoc {
  name: string;
  type: PropertyType;
  config: Record<string, unknown>;
}

export interface NewProperty {
  name: string;
  type: PropertyType;
  config?: Record<string, unknown>;
}

export interface NewView {
  name: string;
  type: ViewConfig["type"];
  hostPageId?: PageId | null;
  config?: ViewConfigInput;
  afterViewId?: ViewId | null;
}

export interface PatchRowInput {
  props: RowProps;
  ifMatch: number;
}

/** A move in the manual order, with the values it changes (a card dropped into another column). */
export type MoveRowInput = Pick<PatchRowBody, "props" | "move">;

export interface DatabaseApi extends Reads {
  createCollection(w: WriteCall, body: CreateCollectionBody): Promise<CollectionBundle>;
  /** A string is the new description. */
  patchCollection(w: WriteCall, id: CollectionId, patch: string | PatchCollectionBody): Promise<Collection>;
  createRow(w: WriteCall, id: CollectionId, body: { props?: RowProps; afterRowId?: RowId | null; templateId?: PageId }): Promise<CreateRowResponse>;
  patchRow(w: WriteCall, rowId: RowId, input: PatchRowInput): Promise<PatchRowResponse | QueuedOffline>;
  /** Online only: never queued, and sent without If-Match. */
  moveRow(w: WriteCall, rowId: RowId, input: MoveRowInput): Promise<PatchRowResponse>;
  createProperty(w: WriteCall, id: CollectionId, body: NewProperty): Promise<PropertyResponse>;
  putProperty(w: WriteCall, id: PropertyId, input: { doc: PropertyDoc; ifMatch: number }): Promise<PutPropertyResponse>;
  deleteProperty(w: WriteCall, id: PropertyId): Promise<PropertyResponse>;
  /** Online only: reorders the property for every page of the database (null = first). */
  moveProperty(w: WriteCall, id: PropertyId, afterPropertyId: PropertyId | null): Promise<PropertyResponse>;
  createView(w: WriteCall, id: CollectionId, body: NewView): Promise<ViewResponse>;
  putView(w: WriteCall, id: ViewId, input: { config: unknown; ifMatch: number }): Promise<ViewResponse>;
  /** `putView` for a page that is being hidden or unloaded; without `ifMatch` the version check is skipped. */
  putViewKeepalive?(w: WriteCall, id: ViewId, input: { config: unknown; ifMatch?: number }): Promise<ViewResponse>;
  moveView(w: WriteCall, id: ViewId, afterViewId: ViewId | null): Promise<ViewResponse>;
  duplicateView(w: WriteCall, id: ViewId): Promise<ViewResponse>;
  deleteView(w: WriteCall, id: ViewId): Promise<DeleteViewResponse>;
  duplicateRow(w: WriteCall, rowId: RowId): Promise<DuplicatePageResponse>;
  trashRow(w: WriteCall, rowId: RowId): Promise<TrashPageResponse>;
  restoreRow(w: WriteCall, rowId: RowId): Promise<RestorePageResponse>;
  duplicateCollection(w: WriteCall, id: CollectionId, opts?: { forBlock?: boolean }): Promise<CollectionBundle>;
  trashCollection(w: WriteCall, id: CollectionId): Promise<TrashPageResponse>;
  restoreCollection(w: WriteCall, id: CollectionId): Promise<RestorePageResponse>;
  /** A row's page cover. No If-Match: the last write wins. Online only. */
  /** May resolve `QueuedOffline`: a cover change waits in the outbox. */
  setRowCover?(w: WriteCall, rowId: RowId, cover: PageCover | null): Promise<PageResponse | QueuedOffline>;
  /** A row's page icon. Online only. */
  setRowIcon?(w: WriteCall, rowId: RowId, icon: string | null): Promise<PageResponse>;
  templates?: TemplatesApi;
}

interface OpSpec {
  kind: DbMutationKind;
  method: MutationOp["method"];
  path: string;
  body: unknown;
  ifMatch?: number | undefined;
  keepalive?: boolean;
}

function op(w: WriteCall, spec: OpSpec): MutationOp {
  return {
    kind: spec.kind,
    method: spec.method,
    path: spec.path,
    body: spec.body,
    account: w.account,
    userId: w.userId,
    workspaceId: w.workspaceId,
    clientMutationId: w.clientMutationId,
    ...(spec.ifMatch === undefined ? {} : { ifMatch: spec.ifMatch }),
    ...(spec.keepalive === true ? { keepalive: true } : {}),
  };
}

/** The op for a row patch: the offline layer replays it, so it is exported next to its kind. `ifMatch` = the row's local version. */
export function rowPatchOp(w: WriteCall, rowId: RowId, input: PatchRowInput): MutationOp {
  return op(w, { kind: ROW_PATCH_KIND, method: "PATCH", path: `${base(w)}/rows/${rowId}`, body: { props: input.props }, ifMatch: input.ifMatch });
}

type Writes = Omit<DatabaseApi, keyof Reads>;

function writesOf(handle: () => ApiHandle): Writes {
  const mutate = <T>(operation: MutationOp, schema: { parse(data: unknown): T }): Promise<T | QueuedOffline> =>
    handle().gateway.mutate(operation, schema);
  // Only the row patch and the cover change may resolve `QueuedOffline`; every other write needs a server answer.
  const mutateOnline = <T>(operation: MutationOp, schema: { parse(data: unknown): T }): Promise<T> =>
    requireOnline(mutate(operation, schema));
  const at = (w: WriteCall, id: string, tail: string): string => `${base(w)}/${tail.replace(":id", id)}`;
  return {
    createCollection: (w, body) => mutateOnline(op(w, { kind: "database.createCollection", method: "POST", path: `${base(w)}/collections`, body }), CollectionBundle),
    patchCollection: (w, id, patch) =>
      mutateOnline(
        op(w, { kind: "database.patchCollection", method: "PATCH", path: at(w, id, "collections/:id"), body: typeof patch === "string" ? { description: patch } : patch }),
        Collection,
      ),
    createRow: (w, id, body) => mutateOnline(op(w, { kind: "database.createRow", method: "POST", path: at(w, id, "collections/:id/rows"), body }), CreateRowResponse),
    patchRow: (w, rowId, input) => mutate(rowPatchOp(w, rowId, input), PatchRowResponse),
    moveRow: (w, rowId, input) => mutateOnline(op(w, { kind: "database.moveRow", method: "PATCH", path: at(w, rowId, "rows/:id"), body: input }), PatchRowResponse),
    createProperty: (w, id, body) =>
      mutateOnline(op(w, { kind: "database.createProperty", method: "POST", path: at(w, id, "collections/:id/properties"), body: { ...body, showInViews: false } }), PropertyResponse),
    putProperty: (w, id, input) =>
      mutateOnline(op(w, { kind: "database.putProperty", method: "PUT", path: at(w, id, "properties/:id"), body: input.doc, ifMatch: input.ifMatch }), PutPropertyResponse),
    deleteProperty: (w, id) => mutateOnline(op(w, { kind: "database.deleteProperty", method: "DELETE", path: at(w, id, "properties/:id"), body: {} }), PropertyResponse),
    moveProperty: (w, id, afterPropertyId) =>
      mutateOnline(op(w, { kind: "database.moveProperty", method: "POST", path: at(w, id, "properties/:id/move"), body: { afterPropertyId } }), PropertyResponse),
    createView: (w, id, body) => mutateOnline(op(w, { kind: "database.createView", method: "POST", path: at(w, id, "collections/:id/views"), body }), ViewResponse),
    putView: (w, id, input) =>
      mutateOnline(op(w, { kind: "database.putView", method: "PUT", path: at(w, id, "views/:id"), body: { config: input.config }, ifMatch: input.ifMatch }), ViewResponse),
    putViewKeepalive: (w, id, input) =>
      mutateOnline(
        op(w, { kind: "database.putView", method: "PUT", path: at(w, id, "views/:id"), body: { config: input.config }, ifMatch: input.ifMatch, keepalive: true }),
        ViewResponse,
      ),
    moveView: (w, id, afterViewId) =>
      mutateOnline(op(w, { kind: "database.moveView", method: "POST", path: at(w, id, "views/:id/move"), body: { afterViewId } }), ViewResponse),
    duplicateView: (w, id) =>
      mutateOnline(op(w, { kind: "database.duplicateView", method: "POST", path: at(w, id, "views/:id/duplicate"), body: {} }), ViewResponse),
    deleteView: (w, id) => mutateOnline(op(w, { kind: "database.deleteView", method: "DELETE", path: at(w, id, "views/:id"), body: {} }), DeleteViewResponse),
    duplicateRow: (w, rowId) =>
      mutateOnline(op(w, { kind: "database.duplicateRow", method: "POST", path: at(w, rowId, "pages/:id/duplicate"), body: { includeChildren: true } }), DuplicatePageResponse),
    trashRow: (w, rowId) => mutateOnline(op(w, { kind: "database.trashRow", method: "POST", path: at(w, rowId, "pages/:id/trash"), body: {} }), TrashPageResponse),
    restoreRow: (w, rowId) =>
      mutateOnline(op(w, { kind: "database.restoreRow", method: "POST", path: at(w, rowId, "pages/:id/restore"), body: {} }), RestorePageResponse),
    duplicateCollection: (w, id, opts) =>
      mutateOnline(op(w, { kind: "database.duplicateCollection", method: "POST", path: at(w, id, "collections/:id/duplicate"), body: { ...opts } }), CollectionBundle),
    trashCollection: (w, id) =>
      mutateOnline(op(w, { kind: "database.trashCollection", method: "POST", path: at(w, id, "pages/:id/trash"), body: {} }), TrashPageResponse),
    restoreCollection: (w, id) =>
      mutateOnline(op(w, { kind: "database.restoreCollection", method: "POST", path: at(w, id, "pages/:id/restore"), body: {} }), RestorePageResponse),
    setRowCover: (w, rowId, cover) => mutate(op(w, { kind: "database.setRowCover", method: "PATCH", path: at(w, rowId, "pages/:id"), body: { cover } }), PageResponse),
    setRowIcon: (w, rowId, icon) => mutateOnline(op(w, { kind: "database.setRowIcon", method: "PATCH", path: at(w, rowId, "pages/:id"), body: { icon } }), PageResponse),
  };
}

export function createDatabaseApi(handle: () => ApiHandle): DatabaseApi {
  return { ...readsOf(handle), ...writesOf(handle), templates: createTemplatesApi(handle) };
}

export const databaseApi: DatabaseApi = createDatabaseApi(() => api());
