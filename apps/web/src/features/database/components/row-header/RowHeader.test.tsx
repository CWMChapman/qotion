// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions } from "../../store.ts";
import { COLLECTION, NOTES, ROW, ROW_DEFAULT, TAG, USER, WS, fakeApi } from "../values/test-api.ts";
import { RowHeader } from "./RowHeader.tsx";

const net = vi.hoisted(() => ({ reachable: true }));
vi.mock("../../../../common/offline/connectivity.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../common/offline/connectivity.ts")>()),
  isServerReachable: () => net.reachable,
}));
vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

setupDom();

beforeEach(async () => {
  vi.clearAllMocks();
  net.reachable = true;
  vi.mocked(fakeApi.fetchAllRows).mockResolvedValue({ rows: [ROW_DEFAULT()], truncated: false });
  vi.mocked(fakeApi.moveProperty).mockImplementation(async () => {
    throw new Error("stop");
  });
  databaseActions.bind(null);
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(COLLECTION);
});

describe("RowHeader reorder", () => {
  it("has a handle per listed property (not the title); Alt+Down moves the property after the next one", () => {
    render(<RowHeader rowId={ROW} />);
    expect(screen.queryByRole("button", { name: "Reorder Name" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Notes" }), { key: "ArrowDown", altKey: true });
    expect(fakeApi.moveProperty).toHaveBeenCalledWith(expect.anything(), NOTES, TAG);
  });

  it("Alt+Up on the second property moves it to the front", () => {
    render(<RowHeader rowId={ROW} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Tag" }), { key: "ArrowUp", altKey: true });
    expect(fakeApi.moveProperty).toHaveBeenCalledWith(expect.anything(), TAG, null);
  });

  it("has no handles while the server is unreachable", () => {
    net.reachable = false;
    render(<RowHeader rowId={ROW} />);
    expect(screen.queryByRole("button", { name: /^Reorder / })).toBeNull();
  });
});
