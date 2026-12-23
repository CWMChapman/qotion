// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Collection, CollectionId, TeamId, UserId, View, ViewId, WorkspaceId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { databaseApi } from "./api.ts";
import { DatabaseView } from "./DatabaseView.tsx";
import { databaseActions, databaseStore } from "./store.ts";

setupDom();

// The HTTP edge is the only fake, as in DatabaseView.test.tsx.
const route = vi.hoisted(() => ({ get: (path: string): Promise<unknown> => Promise.reject(new Error(`no route for ${path}`)) }));
vi.mock("../../common/api/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../common/api/index.ts")>();
  const handle = { client: { get: (path: string) => route.get(path) }, gateway: {}, accounts: { indexFor: () => 0 } };
  return { ...actual, api: () => handle as never };
});

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const COLLECTION = uid(3) as CollectionId;
const AT = "2026-12-09T10:00:00.000Z";

const collection: Collection = {
  id: COLLECTION,
  workspaceId: uid(10) as WorkspaceId,
  teamId: uid(2) as TeamId,
  title: "Tasks",
  description: "Use this template",
  isInline: false,
  parentPageId: null,
  version: 1,
  createdAt: AT,
  updatedAt: AT,
};

const view: View = {
  collectionId: COLLECTION,
  hostPageId: null,
  position: "a0",
  version: 1,
  config: { v: 1, id: uid(8) as ViewId, name: "Table", type: "table", visible: [], widths: {}, sorts: [], quickFilters: [] },
};

let workspace = 0;

/** Each test binds its own workspace, which clears what the previous one loaded. */
function open(stored: Partial<Collection>, disabled = false, hostMenu = true): void {
  workspace += 1;
  databaseActions.bind({ userId: uid(1) as UserId, workspaceId: uid(20 + workspace) as WorkspaceId });
  const bundle = { collection: { ...collection, ...stored }, properties: [], views: [view] };
  route.get = (path) => Promise.resolve(path.includes("/rows") ? { rows: [], nextCursor: null, truncated: false } : bundle);
  render(
    <DatabaseView collectionId={COLLECTION} title="Tasks" titleDisabled={disabled} chrome={hostMenu ? { actions: <></> } : undefined} onSelectView={() => undefined} onOpen={() => undefined} />,
  );
}

const field = () => screen.queryByLabelText<HTMLTextAreaElement>("Database description");
const button = (name: string) => screen.queryByRole("button", { name });
const click = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

describe("database description visibility", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
  });
  afterEach(() => void vi.restoreAllMocks());

  it("hides the description and brings it back, saving the flag each time", async () => {
    const patch = vi
      .spyOn(databaseApi, "patchCollection")
      .mockImplementation(async (_call, _id, body) => ({ ...collection, ...(typeof body === "string" ? { description: body } : body), version: 2 }));
    open({});
    await screen.findByRole("button", { name: "Hide description" });
    expect(field()?.value).toBe("Use this template");

    await click("Hide description");
    expect(field()).toBeNull();
    expect(button("Add description")).toBeNull();
    expect(patch).toHaveBeenLastCalledWith(expect.anything(), COLLECTION, { descriptionHidden: true });

    await click("Show description");
    expect(field()?.value).toBe("Use this template");
    expect(patch).toHaveBeenLastCalledWith(expect.anything(), COLLECTION, { descriptionHidden: false });
    expect(databaseStore.getState().collections[COLLECTION]?.descriptionHidden).toBe(false);
  });

  it("offers a viewer no controls and keeps a hidden description hidden", async () => {
    open({ descriptionHidden: true }, true);
    await screen.findByRole("tab", { name: /Table/ });
    expect(screen.queryByText("Use this template")).toBeNull();
    expect(button("Show description")).toBeNull();
    expect(button("Hide description")).toBeNull();
  });

  it("offers Add description only while there is no text", async () => {
    open({ description: "" });
    await screen.findByRole("button", { name: "Add description" });
    expect(button("Hide description")).toBeNull();
  });

  it("moves the control into the database menu on mobile", async () => {
    const phone = Object.assign(new EventTarget(), { matches: true, media: "" }) as unknown as MediaQueryList;
    vi.spyOn(window, "matchMedia").mockReturnValue(phone);
    const patch = vi.spyOn(databaseApi, "patchCollection").mockResolvedValue({ ...collection, descriptionHidden: true, version: 2 });
    open({}, false, false);
    // The loading header's menu button is disabled; wait for the database.
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Database actions" }).disabled).toBe(false));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Database actions" })));
    await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Hide description" })));
    expect(field()).toBeNull();
    expect(patch).toHaveBeenLastCalledWith(expect.anything(), COLLECTION, { descriptionHidden: true });
  });
});
