// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageId, TeamId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { toastStore } from "../../../common/ui/index.ts";
import { pageActions, pageStore } from "../store.ts";
import { undoStack } from "../../../common/undo/index.ts";
import { movePage, trashPage } from "./pageCommands.ts";
import { DeleteForeverDialog, rememberTrashToast } from "./trashActions.tsx";

vi.mock("../../account/index.ts", () => ({ useAccount: () => ({ accountIndex: 0, workspace: { slug: "ws" } }) }));

const PAGE_ID = "01950000-0000-7000-8000-000000000101" as PageId;
const TEAM_ID = "01950000-0000-7000-8000-000000000020" as TeamId;

setupDom();

afterEach(() => {
  vi.restoreAllMocks();
  undoStack.clear();
  toastStore.clear();
});

describe("page commands", () => {
  it("drops the trash toast once the page is deleted permanently", async () => {
    vi.spyOn(pageActions, "deleteForever").mockResolvedValue(true);
    const dismiss = vi.spyOn(toastStore, "dismiss");
    const toastId = toastStore.show({ message: "Moved to Trash" });
    rememberTrashToast(PAGE_ID, toastId);
    render(<DeleteForeverDialog pageId={PAGE_ID} title="Doc" onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith(toastId));
  });

  it("pushes one undo entry for a trash, and undoing it restores the page", async () => {
    vi.spyOn(pageActions, "trash").mockResolvedValue(true);
    const restore = vi.spyOn(pageActions, "restore").mockResolvedValue(true);
    const push = vi.spyOn(undoStack, "push");
    await trashPage(PAGE_ID, { n: "0", slug: "ws" });
    expect(push).toHaveBeenCalledTimes(1);
    await undoStack.undoLast();
    expect(restore).toHaveBeenCalledWith(PAGE_ID);
    expect(toastStore.getState()).toHaveLength(0);
    expect(undoStack.undoLast()).toBeNull();
  });

  it("leaves no undo entry and says so when the trash fails", async () => {
    vi.spyOn(pageActions, "trash").mockResolvedValue(false);
    await trashPage(PAGE_ID, { n: "0", slug: "ws" });
    expect(undoStack.undoLast()).toBeNull();
    expect(toastStore.getState().map((t) => t.message)).toEqual(["Couldn't move the page to Trash"]);
  });

  it("calls no API and says why when offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const trash = vi.spyOn(pageActions, "trash");
    const list = vi.spyOn(pageActions, "listMoveTargets");
    await trashPage(PAGE_ID, { n: "0", slug: "ws" });
    await movePage(PAGE_ID, { teamId: TEAM_ID, parentPageId: null, afterId: null });
    expect(trash).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    expect(toastStore.getState().map((t) => t.message)).toContain("You're offline — this needs a connection");
  });

  it("says why a move failed", async () => {
    vi.spyOn(pageActions, "listMoveTargets").mockResolvedValue(null);
    vi.spyOn(pageActions, "move").mockResolvedValue(false);
    vi.spyOn(pageStore, "getState").mockReturnValue({ ...pageStore.getState(), error: "Page is in Trash" });
    const show = vi.spyOn(toastStore, "show");
    await movePage(PAGE_ID, { teamId: TEAM_ID, parentPageId: null, afterId: null });
    expect(show).toHaveBeenCalledWith({ message: "Couldn't move the page: Page is in Trash" });
  });
});
