import { PageId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { undoStack } from "../../common/undo/index.ts";
import { buildSidebarActions, type StoreActionDeps } from "./storeActions.ts";
import type { TreePage, TreePages } from "./tree.ts";

const PAGE = PageId.parse("00000000-0000-4000-8000-000000000001");

/** Only what `restore` touches. */
function setup(failure: Error) {
  const load = vi.fn(async () => undefined);
  const onError = vi.fn();
  const env = {
    api: { restore: vi.fn(async () => Promise.reject(failure)) },
    ctx: () => ({}),
    newId: () => "m",
    onError,
  };
  const deps = { env, load, state: () => ({ lastTrashed: null }), patch: vi.fn() } as unknown as StoreActionDeps;
  return { actions: buildSidebarActions(deps), load, onError };
}

describe("sidebar undo of Move to Trash", () => {
  it.each([
    { code: "NOT_TRASHED", status: 409, toasts: [], loads: 1 },
    { code: "NOT_FOUND", status: 404, toasts: ["That page was deleted permanently"], loads: 0 },
  ] as const)("handles $code without an error row", async ({ code, status, toasts, loads }) => {
    undoStack.clear();
    toastStore.clear();
    const { actions, load, onError } = setup(new ApiError(code, code, { status }));
    await actions.restore(PAGE);
    expect(toastStore.getState().map((toast) => toast.message)).toEqual(toasts);
    expect(load).toHaveBeenCalledTimes(loads);
    expect(onError).not.toHaveBeenCalled();
    toastStore.clear();
  });
});

const TEAM = "00000000-0000-4000-8000-0000000000aa";
const [A, B, C] = [2, 3, 4].map((n) => PageId.parse(`00000000-0000-4000-8000-00000000000${n}`)) as [PageId, PageId, PageId];

/** A root level of three pages; every request succeeds unless a test says otherwise. */
function tree() {
  const page = (id: PageId, position: string) =>
    ({ id, teamId: TEAM, parentType: "team", parentPageId: null, title: id.slice(-1), icon: null, position, version: 1 });
  let state = {
    pages: { [A]: page(A, "a"), [B]: page(B, "b"), [C]: page(C, "c") } as unknown as TreePages,
    children: {},
    teams: [],
    favorites: [],
    lastTrashed: null,
    lastMove: null,
  };
  const api = {
    trash: vi.fn(async ({ pageId }: { pageId: PageId }) => ({ trashedIds: [pageId] })),
    restore: vi.fn<(input: { pageId: PageId }) => Promise<void>>(async () => undefined),
    move: vi.fn(async ({ pageId }: { pageId: PageId }) => {
      const moved = state.pages[pageId] as TreePage;
      return { page: { ...moved, version: moved.version + 1 }, movedIds: [pageId] };
    }),
  };
  const pending = new Map();
  let ids = 0;
  const env = {
    api,
    ctx: () => ({}),
    state: () => state,
    apply: (pages: TreePages) => void (state = { ...state, pages }),
    pending: () => pending,
    newId: () => `m${(ids += 1)}`,
    onError: vi.fn(),
  };
  const patch = (next: object) => void (state = { ...state, ...next });
  const deps = { env, load: vi.fn(async () => undefined), state: () => state, patch } as unknown as StoreActionDeps;
  undoStack.clear();
  toastStore.clear();
  const initial = state.pages;
  /** What the reload after a restore elsewhere does: the rows are back. */
  const reload = () => void (state = { ...state, pages: initial });
  return { actions: buildSidebarActions(deps), api, reload };
}

describe("sidebar trash and move on the undo stack", () => {
  it("undoes newest first, and a toast's Undo and Cmd+Z share one entry", async () => {
    const { actions, api } = tree();
    await actions.trash(A);
    await actions.move(B, { teamId: TEAM, parentPageId: C, afterId: null } as never);
    const toast = toastStore.getState().at(-1);

    await undoStack.undoLast();
    expect(toastStore.getState()).toHaveLength(0);
    expect(api.move).toHaveBeenCalledTimes(2);
    expect(api.restore).not.toHaveBeenCalled();
    await toast?.action?.onAction();
    expect(api.move).toHaveBeenCalledTimes(2);

    await undoStack.undoLast();
    expect(api.restore).toHaveBeenCalledWith(expect.objectContaining({ pageId: A }));
    expect(undoStack.undoLast()).toBeNull();
  });

  it("keeps a move through a restore of that page, but not a trash", async () => {
    const { actions, api, reload } = tree();
    await actions.move(B, { teamId: TEAM, parentPageId: C, afterId: null } as never);
    await actions.trash(B);
    reload();
    undoStack.dropFor(B, "restored");
    await undoStack.undoLast();
    expect(api.restore).not.toHaveBeenCalled();
    expect(api.move).toHaveBeenCalledTimes(2);
  });

  it("undoes a trash still in flight once it succeeds, not the older one", async () => {
    const { actions, api } = tree();
    await actions.trash(A);
    let answer = (): void => undefined;
    api.trash.mockImplementationOnce(
      ({ pageId }) => new Promise((resolve) => (answer = () => resolve({ trashedIds: [pageId] }))),
    );
    const trashing = actions.trash(B);
    const undone = undoStack.undoLast();
    expect(api.restore).not.toHaveBeenCalled();
    answer();
    await Promise.all([trashing, undone]);
    expect(api.restore.mock.calls.map(([input]) => input.pageId)).toEqual([B]);
    expect(toastStore.getState().map((toast) => toast.message)).not.toContain('Moved “3” to Trash');
  });

  it("forgets only the failed entry", async () => {
    const { actions, api } = tree();
    await actions.move(A, { teamId: TEAM, parentPageId: C, afterId: null } as never);
    api.trash.mockRejectedValueOnce(new Error("nope"));
    await actions.trash(A);
    await undoStack.undoLast();
    expect(api.restore).not.toHaveBeenCalled();
    expect(api.move).toHaveBeenCalledTimes(2);
  });
});
