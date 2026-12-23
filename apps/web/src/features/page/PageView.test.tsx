// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { PageView } from "./PageView.tsx";

const PAGE_ID = "01950000-0000-7000-8000-000000000101";
const USER_ID = "01950000-0000-7000-8000-000000000001";
const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TEAM_ID = "01950000-0000-7000-8000-000000000020";

const capturedEditorProps: Array<{
  inlineThreads?: readonly { id: string }[];
  focusBlockId?: string;
  onCommentBlock?: (blockId: string) => void;
  onOpenThreads?: (ids: string[], rect: () => null) => void;
}> = [];

const routeSearch = vi.hoisted(() => ({ search: "", location: { pathname: "", search: "" } }));

vi.mock("../../common/routing/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../common/routing/index.ts")>();
  return {
    ...actual,
    // Like the real hook: the same object until a navigation.
    useLocation: () => {
      if (routeSearch.location.search !== routeSearch.search) {
        routeSearch.location = { pathname: "/u/0/w/ada-1a2b/p/01950000-0000-7000-8000-000000000101", search: routeSearch.search };
      }
      return routeSearch.location;
    },
  };
});

vi.mock("../account/index.ts", () => ({
  useAccount: () => ({
    accountIndex: 0,
    userId: USER_ID,
    workspace: { id: WORKSPACE_ID, slug: "ada-1a2b", name: "Ada Workspace" },
  }),
  useAccountStore: (select: (state: { current: null; workspace: null }) => unknown) =>
    select({ current: null, workspace: null }),
}));

const store = vi.hoisted(() => ({
  pageId: "01950000-0000-7000-8000-000000000101",
  loading: false,
  error: null,
  threads: [{ id: "thr_1", blockId: "blk_9", resolvedAt: "2026-12-10T00:00:00.000Z", comments: [] }],
}));

vi.mock("../comments/index.ts", () => ({
  useThreadsSettled: () => true,
  commentsStore: { getState: () => store, actions: { refresh: async () => undefined } },
  currentOrphans: () => new Set(),
  InlineComposerPopover: (props: { anchor: { blockId?: string }; onClose: () => void }) => (
    <button type="button" data-testid="inline-composer" data-block={props.anchor.blockId} onClick={props.onClose}>
      Close composer
    </button>
  ),
  ThreadPopover: () => <div data-testid="thread-popover" />,
  useInlineThreads: () => [{ id: "thr_1" }],
  useCommentSummary: () => undefined,
  useOpenThreadCount: () => 0,
  PageDiscussion: () => null,
  requestPageComment: () => undefined,
  CommentsPanel: (props: { pageId: string }) => <div data-testid="comments-panel">{props.pageId}</div>,
}));

vi.mock("../editor/index.ts", () => ({
  CollabEditor: (props: (typeof capturedEditorProps)[number]) => {
    capturedEditorProps.push(props);
    return (
      <>
        <button type="button" onClick={() => props.onCommentBlock?.("blk_2")}>
          Comment block
        </button>
        <button type="button" onClick={() => props.onOpenThreads?.(["thr_2"], () => null)}>
          Open thread
        </button>
      </>
    );
  },
}));

vi.mock("../database/index.ts", () => ({
  DatabaseView: () => <div />,
  RowHeader: () => <div />,
  databaseActions: { loadCollection: vi.fn() },
  useDatabase: () => false,
}));

vi.mock("../notifications/index.ts", () => ({
  WatchMenuItems: () => (
    <>
      <button type="button" role="menuitem">Watch page</button>
      <button type="button" role="menuitem">Mute page</button>
      <button type="button" role="menuitem">Default notifications</button>
    </>
  ),
}));

vi.mock("../sidebar/index.ts", () => ({
  sidebarActions: {},
  sidebarStore: { subscribe: () => () => {}, getState: () => ({ favorites: [], databaseIds: {}, teams: [] }) },
}));

vi.mock("./useLastEdited.ts", () => ({ useLastEdited: () => null }));

vi.mock("./store.ts", () => ({
  pageStore: { getState: () => ({ draftTitle: "Design Doc" }) },
  pageActions: {
    load: vi.fn(),
    setTitle: vi.fn(),
    trash: vi.fn(async () => false),
  },
}));

vi.mock("./useStore.ts", () => ({
  usePage: (select: (state: unknown) => unknown) =>
    select({
      detail: {
        page: {
          id: PAGE_ID,
          workspaceId: WORKSPACE_ID,
          teamId: TEAM_ID,
          parentPageId: null,
          title: "Design Doc",
          icon: null,
          coverUrl: null,
          isLocked: false,
          archivedAt: null,
          position: "a0",
          version: 1,
          createdBy: USER_ID,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        breadcrumbs: [],
        canEdit: true,
      },
      draftTitle: "Design Doc",
      loading: false,
      missing: false,
      error: null,
    }),
}));

setupDom();

describe("PageView", () => {
  beforeEach(() => {
    capturedEditorProps.length = 0;
  });

  it("toggles the comments drawer from the header button and renders WatchMenuItems in PageMenu", async () => {
    routeSearch.search = "";
    window.history.replaceState(null, "", "/");
    render(<PageView pageId={PAGE_ID} database={null} />);

    expect(screen.queryByRole("region", { name: "Comments panel" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Comments" }));
    expect(screen.getByRole("region", { name: "Comments panel" })).toBeTruthy();
    expect(screen.getByTestId("comments-panel").textContent).toBe(PAGE_ID);

    fireEvent.click(screen.getByRole("button", { name: "Close comments" }));
    expect(screen.queryByRole("region", { name: "Comments panel" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    expect(screen.getByRole("menuitem", { name: "Watch page" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Mute page" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Default notifications" })).toBeTruthy();
  });

  it("opens the panel on a linked resolved thread, which wins over the #block- target", async () => {
    routeSearch.search = "?thread=thr_1";
    window.history.replaceState(null, "", "/u/0/w/ada-1a2b/p/" + PAGE_ID + "?thread=thr_1#block-blk_9");
    render(<PageView pageId={PAGE_ID} database={null} />);

    expect(await screen.findByRole("region", { name: "Comments panel" })).toBeTruthy();
    const lastProps = capturedEditorProps.at(-1);
    expect(lastProps?.inlineThreads?.map((thread) => thread.id)).toEqual(["thr_1"]);
    expect(lastProps?.focusBlockId).toBeUndefined();
  });

  it("composes a block comment and opens a thread in popovers, never in the panel", () => {
    routeSearch.search = "";
    window.history.replaceState(null, "", "/");
    render(<PageView pageId={PAGE_ID} database={null} />);

    fireEvent.click(screen.getByRole("button", { name: "Comment block" }));
    expect(screen.getByTestId("inline-composer").getAttribute("data-block")).toBe("blk_2");
    fireEvent.click(screen.getByRole("button", { name: "Close composer" }));
    expect(screen.queryByTestId("inline-composer")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open thread" }));
    expect(screen.getByTestId("thread-popover")).toBeTruthy();
    expect(screen.queryByTestId("comments-panel")).toBeNull();
  });

  it("reopens a closed panel when the same ?thread= link is navigated to again", async () => {
    routeSearch.search = "?thread=thr_1";
    window.history.replaceState(null, "", "/");
    const view = render(<PageView pageId={PAGE_ID} database={null} />);
    await screen.findByTestId("comments-panel");
    fireEvent.click(screen.getByRole("button", { name: "Close comments" }));
    expect(screen.queryByTestId("comments-panel")).toBeNull();

    // The router hands out a new location object for each navigation, even to the same URL.
    routeSearch.location = { ...routeSearch.location };
    view.rerender(<PageView pageId={PAGE_ID} database={null} />);
    expect(await screen.findByTestId("comments-panel")).toBeTruthy();
  });
});
