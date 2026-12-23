import { describe, expect, it } from "vitest";
import { extractPointers } from "./pointers.ts";

const COL_1 = "01950000-0000-7000-8000-000000000001";
const COL_2 = "01950000-0000-7000-8000-000000000002";
const VIEW_1 = "01950000-0000-7000-8000-000000000011";
const VIEW_2 = "01950000-0000-7000-8000-000000000012";

describe("embeds/extractPointers", () => {
  it("extracts unique databaseView pointers and collapses duplicates", () => {
    const pointers = extractPointers([
      { id: "b1", type: "paragraph", props: {} },
      { id: "b2", type: "databaseView", props: { databaseId: COL_1, viewId: VIEW_1 } },
      { id: "b3", type: "databaseView", props: { databaseId: COL_1, viewId: VIEW_1 } },
      { id: "b4", type: "databaseView", props: { databaseId: COL_2, viewId: VIEW_2 } },
    ]);

    expect(pointers).toEqual([
      { collectionId: COL_1, viewId: VIEW_1 },
      { collectionId: COL_2, viewId: VIEW_2 },
    ]);
  });

  it("skips malformed databaseView blocks", () => {
    const pointers = extractPointers([
      { id: "", type: "databaseView", props: { databaseId: COL_1, viewId: VIEW_1 } },
      { id: "b1", type: "databaseView", props: null },
      { id: "b2", type: "databaseView", props: { databaseId: "not-a-uuid", viewId: VIEW_1 } },
      { id: "b3", type: "databaseView", props: { databaseId: COL_1, viewId: "BAD" } },
      { id: "b4", type: "databaseView", props: { databaseId: COL_1 } },
      { id: "b5", type: "databaseView", props: { databaseId: COL_2, viewId: VIEW_2 } },
    ]);

    expect(pointers).toEqual([{ collectionId: COL_2, viewId: VIEW_2 }]);
  });
});
