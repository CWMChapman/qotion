import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import {
  type CollectionBundle,
  CollectionId,
  OptionId,
  type PageDetail,
  PageId,
  PropertyId,
  RowId,
  type RowsPage,
  TeamId,
  UserId,
  ViewId,
  WorkspaceId,
} from "@tn/core/contracts";
import { closeUserResources, openUserDb } from "./db.ts";
import { searchCache } from "./search.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const USER = UserId.parse(uid(1));
const WS_A = WorkspaceId.parse(uid(10));
const WS_B = WorkspaceId.parse(uid(11));
const TEAM = TeamId.parse(uid(20));
const COL = CollectionId.parse(uid(30));
const VIEW = ViewId.parse(uid(40));
const PROP_TITLE = PropertyId.parse(uid(50));
const PROP_STATUS = PropertyId.parse(uid(51));
const PROP_NOTES = PropertyId.parse(uid(52));
const PROP_URL = PropertyId.parse(uid(53));
const OPT_TODO = OptionId.parse(uid(60));
const OPT_PUBLISHED = OptionId.parse(uid(61));
const ROW_1 = RowId.parse(uid(70));
const ROW_2 = RowId.parse(uid(71));
const PAGE_A = PageId.parse(uid(80));
const PAGE_B = PageId.parse(uid(81));
const AT = "2026-12-09T10:00:00.000Z";

function makeBundle(workspaceId: WorkspaceId): CollectionBundle {
  return {
    collection: {
      id: COL,
      workspaceId,
      teamId: TEAM,
      title: "Event Planner",
      description: "",
      isInline: false,
      parentPageId: null,
      version: 1,
      createdAt: AT,
      updatedAt: AT,
    },
    properties: [
      { collectionId: COL, def: { v: 1, id: PROP_TITLE, name: "Title", type: "title", config: {} }, position: "a0", version: 1 },
      {
        collectionId: COL,
        def: {
          v: 1,
          id: PROP_STATUS,
          name: "Status",
          type: "select",
          config: {
            options: [
              { id: OPT_TODO, name: "Drafting", color: "gray" },
              { id: OPT_PUBLISHED, name: "Done", color: "green" },
            ],
          },
        },
        position: "a1",
        version: 1,
      },
      { collectionId: COL, def: { v: 1, id: PROP_NOTES, name: "Notes", type: "text", config: {} }, position: "a2", version: 1 },
      { collectionId: COL, def: { v: 1, id: PROP_URL, name: "Link", type: "url", config: {} }, position: "a3", version: 1 },
    ],
    views: [
      {
        collectionId: COL,
        hostPageId: null,
        position: "a0",
        version: 1,
        config: { v: 1, id: VIEW, name: "All", type: "table", visible: [PROP_TITLE, PROP_STATUS], widths: {}, sorts: [], quickFilters: [] },
      },
    ],
  };
}

function makeRowsPage(): RowsPage {
  return {
    rows: [
      {
        id: ROW_1,
        collectionId: COL,
        title: "Launch Blog Post",
        props: {
          [PROP_TITLE]: [{ text: "Launch Blog Post" }],
          [PROP_STATUS]: OPT_TODO,
          [PROP_NOTES]: [{ text: "Needs final review" }],
          [PROP_URL]: "https://example.com/launch",
        },
        position: "a0",
        version: 1,
        createdAt: AT,
        createdBy: USER,
        updatedAt: AT,
        updatedBy: USER,
      },
      {
        id: ROW_2,
        collectionId: COL,
        title: "Quarterly Newsletter",
        props: {
          [PROP_TITLE]: [{ text: "Quarterly Newsletter" }],
          [PROP_STATUS]: OPT_PUBLISHED,
        },
        position: "a1",
        version: 1,
        createdAt: AT,
        createdBy: USER,
        updatedAt: "2026-12-09T11:00:00.000Z",
        updatedBy: USER,
      },
    ],
    nextCursor: null,
    truncated: false,
  };
}

function makePageDetail(id: PageId, workspaceId: WorkspaceId, title: string): PageDetail {
  return {
    page: {
      id,
      workspaceId,
      teamId: TEAM,
      parentType: "team",
      parentPageId: null,
      collectionId: null,
      title,
      icon: null,
      position: "a0",
      version: 1,
      createdBy: USER,
      updatedAt: AT,
      trashedAt: null,
    },
    breadcrumbs: [],
    canEdit: true,
  };
}

async function seedResponses(): Promise<void> {
  const db = await openUserDb(USER);
  await db.put("responses", { v: 1, body: makeBundle(WS_A), storedAt: AT, workspaceId: WS_A }, `/api/v1/workspaces/${WS_A}/collections/${COL}`);
  await db.put("responses", { v: 1, body: makeRowsPage(), storedAt: AT, workspaceId: WS_A }, `/api/v1/workspaces/${WS_A}/collections/${COL}/rows`);
  await db.put("responses", { v: 1, body: makePageDetail(PAGE_A, WS_A, "Launch Runbook"), storedAt: AT, workspaceId: WS_A }, `/api/v1/workspaces/${WS_A}/pages/${PAGE_A}`);
  await db.put("responses", { v: 1, body: makePageDetail(PAGE_B, WS_B, "Launch Secret Other WS"), storedAt: AT, workspaceId: WS_B }, `/api/v1/workspaces/${WS_B}/pages/${PAGE_B}`);
  db.close();
}

describe("searchCache", () => {
  afterEach(async () => {
    await closeUserResources(USER);
  });

  it("finds a cached row by title word and excludes other workspaces", async () => {
    await seedResponses();
    const hits = await searchCache({ userId: USER, workspaceId: WS_A, q: "launch" });
    expect(hits.map((h) => h.pageId)).toEqual([ROW_1, PAGE_A]);
    expect(hits[0]).toMatchObject({ kind: "row", parentTitle: "Event Planner", title: "Launch Blog Post" });
    expect(hits[1]).toMatchObject({ kind: "page", title: "Launch Runbook" });
    expect(hits.some((h) => h.pageId === PAGE_B)).toBe(false);
  });

  it("finds a cached row by select option name, text, or url (case-insensitive)", async () => {
    await seedResponses();
    const bySelect = await searchCache({ userId: USER, workspaceId: WS_A, q: "done" });
    expect(bySelect.map((h) => h.pageId)).toEqual([ROW_2]);
    expect(bySelect[0]?.snippet).toBe("Done");

    const byText = await searchCache({ userId: USER, workspaceId: WS_A, q: "FINAL REVIEW" });
    expect(byText.map((h) => h.pageId)).toEqual([ROW_1]);

    const byUrl = await searchCache({ userId: USER, workspaceId: WS_A, q: "example.com/launch" });
    expect(byUrl.map((h) => h.pageId)).toEqual([ROW_1]);
  });

  it("applies queued outbox row patches before matching", async () => {
    await seedResponses();
    const db = await openUserDb(USER);
    await db.add("outbox", {
      v: 1,
      userId: USER,
      workspaceId: WS_A,
      accountIndex: 0,
      clientMutationId: "m-offline-1",
      kind: "database.patchRow",
      method: "PATCH",
      path: `/api/v1/workspaces/${WS_A}/rows/${ROW_1}`,
      body: { props: { [PROP_STATUS]: OPT_PUBLISHED } },
      baseVersion: 1,
      createdAt: AT,
    });
    db.close();

    const hits = await searchCache({ userId: USER, workspaceId: WS_A, q: "done" });
    expect(hits.map((h) => h.pageId)).toEqual([ROW_2, ROW_1]);
  });

  it("returns empty for blank queries and respects limit", async () => {
    await seedResponses();
    expect(await searchCache({ userId: USER, workspaceId: WS_A, q: "   " })).toEqual([]);
    const limited = await searchCache({ userId: USER, workspaceId: WS_A, q: "launch", limit: 1 });
    expect(limited).toHaveLength(1);
  });
});
