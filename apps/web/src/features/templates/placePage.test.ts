// @vitest-environment jsdom
import { PageId, TeamId, UserId, WorkspaceId, type PageSummary } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { undoStack } from "../../common/undo/index.ts";
import { placeNewPage } from "./placePage.ts";

const uuid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const teamId = TeamId.parse(uuid(3));
const BLANK = PageId.parse(uuid(8));
const NEW = PageId.parse(uuid(9));
const page = { id: NEW, teamId, title: "Habit tracker" } as unknown as PageSummary;
const ws = { n: "0", slug: "ada" };
const pathOf = (id: PageId): string => `/u/0/w/ada/p/${id}`;

let calls: string[];
const api = {
  trash: vi.fn((_ctx: unknown, id: PageId): Promise<unknown> => Promise.resolve(calls.push(`trash ${id}`))),
  restore: vi.fn((_ctx: unknown, id: PageId): Promise<unknown> => Promise.resolve(calls.push(`restore ${id}`))),
};
const reload = vi.fn(() => Promise.resolve());

const place = (isBlank?: boolean, { late = false, blank = true } = {}) =>
  placeNewPage({
    ctx: { account: 0, userId: UserId.parse(uuid(1)), workspaceId: WorkspaceId.parse(uuid(2)) },
    page,
    ws,
    reload,
    api,
    late,
    blank,
    replaces: isBlank === undefined ? null : { pageId: BLANK, teamId, parentPageId: null, isBlank: () => isBlank },
  });
const messages = (): string[] => toastStore.getState().map((toast) => toast.message);

beforeEach(() => {
  calls = [];
  window.history.replaceState(null, "", pathOf(BLANK));
});
afterEach(() => {
  undoStack.clear();
  toastStore.clear();
});

describe("placeNewPage", () => {
  it("opens the page; Undo moves it to Trash and goes back", async () => {
    window.history.replaceState(null, "", "/u/0/w/ada");
    await place();
    expect(window.location.pathname).toBe(pathOf(NEW));
    expect(messages()).toEqual(["Added “Habit tracker”"]);
    await undoStack.undoLast();
    expect(calls).toEqual([`trash ${NEW}`]);
    expect(window.location.pathname).toBe("/u/0/w/ada");
    expect(undoStack.undoLast()).toBeNull();
  });

  it("takes the blank page's place; one Undo restores it before removing the new page", async () => {
    await place(true);
    expect(calls).toEqual([`trash ${BLANK}`]);
    expect(messages()).toEqual(["Added “Habit tracker”"]);
    await undoStack.undoLast();
    expect(calls).toEqual([`trash ${BLANK}`, `restore ${BLANK}`, `trash ${NEW}`]);
    expect(window.location.pathname).toBe(pathOf(BLANK));
    expect(undoStack.undoLast()).toBeNull();
  });

  it("keeps a page someone has typed in meanwhile", async () => {
    await place(false);
    expect(calls).toEqual([]);
    expect(messages()).toEqual(["Added “Habit tracker”. Your other page was kept."]);
  });

  it("keeps both pages, and says so, when the blank one cannot be moved to Trash", async () => {
    api.trash.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await place(true);
    expect(messages()).toEqual(["Added “Habit tracker”. Your other page was kept."]);
    await undoStack.undoLast();
    expect(calls).toEqual([`trash ${NEW}`]);
  });

  it("removes nothing when the blank page cannot be restored", async () => {
    await place(true);
    api.restore.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await undoStack.undoLast();
    expect(calls).toEqual([`trash ${BLANK}`]);
    expect(messages()).toEqual(["Couldn't undo. The page is still there."]);
    expect(window.location.pathname).toBe(pathOf(NEW));
  });

  it("stays where the user has gone since", async () => {
    await place(true);
    window.history.replaceState(null, "", "/u/0/w/ada/trash");
    await undoStack.undoLast();
    expect(window.location.pathname).toBe("/u/0/w/ada/trash");
  });

  it("keeps the blank page when the server does not call it blank", async () => {
    await place(true, { blank: false });
    expect(calls).toEqual([]);
    expect(window.location.pathname).toBe(pathOf(NEW));
  });

  it("only offers Undo for a page made after the gallery was closed", async () => {
    await place(true, { late: true });
    expect(window.location.pathname).toBe(pathOf(BLANK));
    expect(calls).toEqual([]);
    expect(messages()).toEqual(["Added “Habit tracker”"]);
    await undoStack.undoLast();
    expect(calls).toEqual([`trash ${NEW}`]);
  });

  it("counts a page someone else has trashed as undone", async () => {
    await place(true);
    api.trash.mockRejectedValueOnce(new ApiError("PAGE_TRASHED", "gone", { status: 409 }));
    await undoStack.undoLast();
    expect(window.location.pathname).toBe(pathOf(BLANK));
    expect(messages()).toEqual([]);
  });
});
