// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vitest";
import { CollectionBundle, RowId, parseViewConfig } from "@tn/core/contracts";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions, databaseSelectors, databaseStore } from "../../store.ts";
import { COLLECTION, ROW_DEFAULT, USER, VIEW, WS, bundle, fakeApi, uid } from "../values/test-api.ts";
import { TableView } from "./TableView.tsx";

const rowRenders = vi.hoisted(() => ({ count: 0 }));
// Every TableRow render draws its row icon once, so this counts row renders.
vi.mock("../row-actions/RowIcon.tsx", () => ({
  RowIcon: () => {
    rowRenders.count += 1;
    return null;
  },
}));
vi.mock("../../store.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = actual.createDatabaseStore({ api, accountIndex: () => 0, newId: () => "cmid-placeholder" });
  return { ...actual, databaseStore: store, databaseActions: store.actions };
});

setupDom();

describe("TableRow", () => {
  it("is not re-rendered when only the parent's onOpen changes", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ ...ROW_DEFAULT(), id: RowId.parse(uid(100 + i)), position: `a${String(i).padStart(2, "0")}1` }));
    vi.mocked(fakeApi.fetchBundle).mockResolvedValue(CollectionBundle.parse(bundle()));
    vi.mocked(fakeApi.fetchAllRows).mockResolvedValue({ rows, truncated: false });
    await databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(COLLECTION, { viewId: VIEW });
    const state = databaseStore.getState();
    const view = databaseSelectors.view(state, VIEW);
    if (view === undefined) throw new Error("fixture view missing");
    const config = parseViewConfig(view.config);
    const schema = databaseSelectors.schema(state, COLLECTION);
    const ctx = { now: new Date(), zone: "UTC", weekStart: 0 as const };
    const commits = vi.fn();
    const dbRef = { collectionId: COLLECTION, viewId: VIEW };
    const table = (onOpen: () => void) => (
      <Profiler id="table" onRender={commits}>
        <TableView dbRef={dbRef} config={config} schema={schema} ctx={ctx} onOpen={onOpen} />
      </Profiler>
    );
    const view1 = render(table(() => undefined));
    expect(rowRenders.count).toBeGreaterThanOrEqual(50);

    rowRenders.count = 0;
    commits.mockClear();
    act(() => view1.rerender(table(() => undefined)));

    expect(commits).toHaveBeenCalled();
    expect(rowRenders.count).toBe(0);
  });
});
