// Test-only fixture for the value and property components: a fake DatabaseApi (every call is a vi.fn) and a
// collection with a title, a text, a select, a formula and one row. Tests bind the store singleton to it.
import { vi } from "vitest";
import {
  CollectionBundle,
  CollectionId,
  Property,
  PropertyId,
  PatchRowResponse,
  Row,
  RowId,
  UserId,
  ViewId,
  WorkspaceId,
} from "@tn/core/contracts";
import type { DatabaseApi } from "../../api.ts";

export const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
export const AT = "2026-12-09T10:00:00.000Z";
export const WS = WorkspaceId.parse(uid(1));
export const USER = UserId.parse(uid(2));
export const COLLECTION = CollectionId.parse(uid(10));
export const VIEW = ViewId.parse(uid(40));
export const ROW = RowId.parse(uid(50));
export const TITLE = PropertyId.parse(uid(20));
export const NOTES = PropertyId.parse(uid(21));
export const TAG = PropertyId.parse(uid(22));
export const CALC = PropertyId.parse(uid(23));
export const OPT_A = uid(30);
export const OPT_B = uid(31);

const base = { collectionId: COLLECTION, position: "a0", version: 1 };
const PROPS = [
  { ...base, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0" },
  { ...base, def: { v: 1, id: NOTES, name: "Notes", type: "text", config: {} }, position: "a1" },
  {
    ...base,
    def: { v: 1, id: TAG, name: "Tag", type: "select", config: { options: [{ id: OPT_A, name: "A", color: "blue" }, { id: OPT_B, name: "B", color: "red" }] } },
    position: "a2",
  },
  { ...base, def: { v: 1, id: CALC, name: "Calc", type: "formula", config: { formulaVersion: 1, expression: `prop("${NOTES}")` } }, position: "a3" },
];

export function rowOf(props: Record<string, unknown>, version = 3, title = "Alpha"): Row {
  return Row.parse({
    id: ROW, collectionId: COLLECTION, title, props, position: "a0", version, createdAt: AT, createdBy: USER, updatedAt: AT, updatedBy: USER,
  });
}

const richText = (s: string) => [{ text: s }];
export const ROW_DEFAULT = (): Row => rowOf({ [TITLE]: richText("Alpha"), [NOTES]: richText("Old"), [TAG]: OPT_A });

export function bundle(): CollectionBundle {
  return CollectionBundle.parse({
    collection: { id: COLLECTION, workspaceId: WS, teamId: uid(4), title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
    properties: PROPS,
    views: [
      {
        collectionId: COLLECTION,
        hostPageId: null,
        config: { v: 1, id: VIEW, name: "Table", type: "table", visible: [TITLE, NOTES, TAG, CALC], widths: {}, sorts: [], quickFilters: [] },
        position: "a0",
        version: 1,
      },
    ],
  });
}

/** What the server answers to a property write: the saved definition at the next version. */
export function putPropertyResult(id: PropertyId, input: { doc: { name: string; type: string; config: Record<string, unknown> }; ifMatch: number }) {
  const def = { v: 1, id, name: input.doc.name, type: input.doc.type, config: input.doc.config };
  return { property: Property.parse({ collectionId: COLLECTION, def, position: "a9", version: input.ifMatch + 1 }), convertedRows: 0 };
}

const unused = async (): Promise<never> => {
  throw new Error("not used by this test");
};

/** The one fake api every value test uses; each test clears its calls and sets what it needs. */
export const fakeApi: DatabaseApi = {
  fetchBundle: vi.fn(async () => bundle()),
  fetchAllRows: vi.fn(async () => ({ rows: [ROW_DEFAULT()], truncated: false })),
  fetchRows: vi.fn(async () => [ROW_DEFAULT()]),
  fetchTrashedRow: vi.fn(async () => []),
  listCollections: vi.fn(unused),
  createCollection: vi.fn(unused),
  patchCollection: vi.fn(unused),
  createRow: vi.fn(unused),
  moveRow: vi.fn(unused),
  patchRow: vi.fn(async () => PatchRowResponse.parse({ row: ROW_DEFAULT(), version: 4, overwrote: [] })),
  createProperty: vi.fn(unused),
  putProperty: vi.fn(async (_w, id, input) => putPropertyResult(id, input)),
  deleteProperty: vi.fn(unused),
  moveProperty: vi.fn(unused),
  createView: vi.fn(unused),
  putView: vi.fn(unused),
  moveView: vi.fn(unused),
  duplicateView: vi.fn(unused),
  deleteView: vi.fn(unused),
  duplicateRow: vi.fn(unused),
  trashRow: vi.fn(unused),
  restoreRow: vi.fn(unused),
  duplicateCollection: vi.fn(unused),
  trashCollection: vi.fn(unused),
  restoreCollection: vi.fn(unused),
};
