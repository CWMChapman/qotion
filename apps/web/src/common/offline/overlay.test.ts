import { describe, expect, it } from "vitest";
import type { OutboxItem } from "./db.ts";
import { workspaceIdOfPath } from "./keys.ts";
import { overlayPending } from "./overlay.ts";

const W = "01950000-0000-7000-8000-000000000011";
const ID = (n: number): string => `01950000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const COLLECTION = ID(1);
const ROW1 = ID(2);
const ROW2 = ID(3);
const P_STATUS = ID(10);
const P_NOTE = ID(11);
const USER = "01950000-0000-7000-8000-000000000001";
const AT = "2026-12-09T10:00:00.000Z";

const row = (id: string, props: Record<string, unknown>) => ({
  id,
  collectionId: COLLECTION,
  title: "T",
  props,
  position: "a0",
  version: 4,
  createdAt: AT,
  createdBy: USER,
  updatedAt: AT,
  updatedBy: USER,
});
const page = () => ({
  rows: [row(ROW1, { [P_STATUS]: ID(20), [P_NOTE]: [{ text: "n" }] }), row(ROW2, { [P_STATUS]: ID(20) })],
  nextCursor: null,
  truncated: false,
});
const patch = (rowId: string, props: Record<string, unknown>, workspaceId = W): OutboxItem =>
  ({
    v: 1,
    userId: USER,
    workspaceId,
    accountIndex: 0,
    clientMutationId: `m-${rowId}-${JSON.stringify(props)}`,
    kind: "database.patchRow",
    method: "PATCH",
    path: `/api/v1/workspaces/${workspaceId}/rows/${rowId}`,
    body: { props },
    baseVersion: 4,
    createdAt: AT,
  }) as OutboxItem;

const ROWS_KEY = `/api/v1/workspaces/${W}/collections/${COLLECTION}/rows`;
type Page = ReturnType<typeof page>;

describe("overlayPending", () => {
  it("patches the queued row's prop and leaves version and other rows alone", () => {
    const out = overlayPending(ROWS_KEY, page(), [patch(ROW1, { [P_STATUS]: ID(21) })]) as Page;
    expect(out.rows[0]?.props[P_STATUS]).toBe(ID(21));
    expect(out.rows[0]?.props[P_NOTE]).toEqual([{ text: "n" }]);
    expect(out.rows[0]?.version).toBe(4);
    expect(out.rows[1]).toEqual(page().rows[1]);
  });

  it("two patches on one row: the last (FIFO) wins; null clears a property", () => {
    const out = overlayPending(`${ROWS_KEY}?cursor=abc`, page(), [
      patch(ROW1, { [P_STATUS]: ID(21) }),
      patch(ROW1, { [P_STATUS]: ID(22), [P_NOTE]: null }),
    ]) as Page;
    expect(out.rows[0]?.props[P_STATUS]).toBe(ID(22));
    expect(out.rows[0]?.props).not.toHaveProperty(P_NOTE);
  });

  it("ignores another workspace's item and another row's item", () => {
    const body = page();
    const other = "01950000-0000-7000-8000-000000000099";
    const out = overlayPending(ROWS_KEY, body, [patch(ROW1, { [P_STATUS]: ID(21) }, other), patch(ID(77), { [P_STATUS]: ID(21) })]);
    expect(out).toBe(body);
  });

  it.each([
    ["the collection bundle", `/api/v1/workspaces/${W}/collections/${COLLECTION}`, { views: [] }],
    ["a page", `/api/v1/workspaces/${W}/pages/p1`, { id: "p1" }],
    ["/me", "/api/v1/me", { id: USER }],
    ["a rows key with an unknown body shape", ROWS_KEY, { items: [] }],
  ])("returns %s unchanged", (_name, key, body) => {
    expect(overlayPending(key, body, [patch(ROW1, { [P_STATUS]: ID(21) })])).toBe(body);
  });
});

describe("overlayPending queued page titles", () => {
  const PAGE = ID(40);
  const rename = (title: string): OutboxItem => ({
    ...patch(ROW1, {}),
    kind: "page.title",
    path: `/api/v1/workspaces/${W}/pages/${PAGE}`,
    body: { title },
    baseVersion: null,
  });

  it("applies the newest title to the cached page detail and to its tree node", () => {
    const items = [rename("First"), rename("Newest")];
    const detail = { page: { id: PAGE, title: "Old", version: 3 }, canEdit: true };
    expect(overlayPending(`/api/v1/workspaces/${W}/pages/${PAGE}`, detail, items)).toEqual({
      page: { id: PAGE, title: "Newest", version: 3 },
      canEdit: true,
    });
    const tree = { teams: [], pages: [{ id: PAGE, title: "Old" }, { id: ID(41), title: "Other" }] };
    expect(overlayPending(`/api/v1/workspaces/${W}/pages/tree`, tree, items)).toEqual({
      teams: [],
      pages: [{ id: PAGE, title: "Newest" }, { id: ID(41), title: "Other" }],
    });
  });
});

describe("workspaceIdOfPath", () => {
  it.each([
    ["/api/v1/workspaces/w1/pages/p1", "w1"],
    ["/api/v1/workspaces/w1", "w1"],
    ["/api/v1/workspaces/w1?x=1", "w1"],
    ["/api/v1/workspaces", null],
    ["/api/v1/me", null],
    ["/api/v1/me/prefs", null],
  ])("%s -> %s", (path, expected) => {
    expect(workspaceIdOfPath(path)).toBe(expected);
  });
});

describe("overlayPending, queued covers", () => {
  const cover: OutboxItem = { ...patch(ROW1, {}), kind: "page.cover", path: `/api/v1/workspaces/${W}/pages/${ROW1}`, body: { cover: { v: 1, kind: "gallery", id: "red" } } };

  it("shows the queued cover on the cached page detail and on the cached row", () => {
    const detail = { page: { id: ROW1, title: "Row" } };
    expect(overlayPending(`/api/v1/workspaces/${W}/pages/${ROW1}`, detail, [cover])).toMatchObject({ page: { cover: { id: "red" } } });
    const rows = overlayPending(ROWS_KEY, page(), [cover]) as { rows: Array<{ cover?: { id: string } }> };
    expect(rows.rows[0]?.cover?.id).toBe("red");
    expect(rows.rows[1]?.cover).toBeUndefined();
  });
});
