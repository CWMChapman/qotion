import { CollectionId, RowId, type PropertyDef, type Row } from "@tn/core/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import type { ServerEventMessage } from "./events.ts";
import { clearRelated, relatedEvent, relatedRef, relatedTitles, rememberRelated, rowsNaming } from "./relatedRefs.ts";

const id = RowId.parse("01950000-0000-7000-8000-000000000001");
const collectionId = CollectionId.parse("01950000-0000-7000-8000-000000000002");
const event = (e: Record<string, unknown>) => e as unknown as ServerEventMessage;
const unread = () => Promise.reject(new Error("not asked"));

beforeEach(clearRelated);

describe("related page cache", () => {
  it("is filled from a response and drops a trashed page", () => {
    rememberRelated([{ id, collectionId, title: "One" }]);
    expect(relatedTitles().get(id)).toBe("One");
    relatedEvent(event({ event: "page.trashed", pageId: id, pageIds: [] }), unread);
    expect(relatedRef(id)).toBeUndefined();
  });

  it("names the rows to read again after a linked page or database is restored", () => {
    const other = RowId.parse("01950000-0000-7000-8000-000000000003");
    const def = { id: "p", type: "relation", config: { targetCollectionId: collectionId } } as unknown as PropertyDef;
    const state = { properties: { [collectionId]: [def] }, rowIdsByCollection: { [collectionId]: [other] }, rows: { [other]: { props: { p: [id] } } } };
    expect(rowsNaming(state, new Set([id]))).toEqual([{ collectionId, ids: [other] }]);
    expect(rowsNaming(state, new Set([collectionId]))).toEqual([{ collectionId, ids: [other] }]);
    expect(rowsNaming(state, new Set([other]))).toEqual([]);
    rememberRelated([{ id, collectionId, title: "One" }]);
    expect(rowsNaming(state, new Set([id]))).toEqual([]);
  });

  it("reads a linked page again when it changes", async () => {
    rememberRelated([{ id, collectionId, title: "One" }]);
    relatedEvent(event({ event: "row.updated", rowId: id }), () => Promise.resolve([{ id, title: "Renamed", icon: "🚀" } as unknown as Row]));
    await Promise.resolve();
    expect(relatedRef(id)).toMatchObject({ title: "Renamed", icon: "🚀" });
  });
});
