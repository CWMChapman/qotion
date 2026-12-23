// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageBody, type PageBodyProps } from "./PageBody.tsx";

const state = vi.hoisted(() => ({ mobile: true, settled: false }));

vi.mock("../../common/layout/useIsMobile.ts", () => ({ useIsMobile: () => state.mobile }));
vi.mock("../../common/routing/index.ts", () => ({ useLocation: () => ({ search: "" }) }));
vi.mock("../comments/index.ts", () => ({
  PageDiscussion: () => null,
  useInlineThreads: () => [],
  useThreadsSettled: () => state.settled,
}));
vi.mock("../database/index.ts", () => ({
  RowHeader: () => null,
  databaseActions: {},
  databaseSelectors: {},
  useDatabase: (select: (s: { scope: null }) => unknown) => select({ scope: null }),
}));
vi.mock("../editor/index.ts", () => ({ CollabEditor: () => <div data-testid="editor" /> }));
vi.mock("./components/MoveBlocksDialog.tsx", () => ({ useBlockMove: () => ({ onMoveBlocks: () => undefined, ui: null }) }));
vi.mock("./components/BlankPageStart.tsx", () => ({ BlankPageStart: () => null, canStartFromTemplate: () => false }));
vi.mock("./RowDiscussion.tsx", () => ({ RowDiscussion: () => null }));

afterEach(cleanup);

const props = {
  detail: { page: { id: "01950000-0000-7000-8000-000000000101", trashedAt: null }, canEdit: true },
  draftTitle: "",
  isRow: false,
  account: { accountIndex: 0, userId: "u", workspaceId: "w", workspaceSlug: "s" },
  comments: { selectedBlockId: undefined, linked: null, draft: null, activeThreadId: undefined },
} as unknown as PageBodyProps;

const hidden = (): boolean => screen.getByTestId("editor").closest(".page-body-hold--waiting") !== null;

describe("PageBody while comments load", () => {
  it("mounts the editor out of sight on a phone, and shows the same editor once settled", () => {
    state.mobile = true;
    state.settled = false;
    const view = render(<PageBody {...props} />);
    const editor = screen.getByTestId("editor");
    expect(hidden()).toBe(true);
    expect(screen.getByLabelText("Loading comments")).toBeTruthy();

    state.settled = true;
    view.rerender(<PageBody {...props} />);
    expect(screen.getByTestId("editor")).toBe(editor);
    expect(hidden()).toBe(false);
    expect(screen.queryByLabelText("Loading comments")).toBeNull();
  });

  it("does not hold the body back on a desktop", () => {
    state.mobile = false;
    state.settled = false;
    render(<PageBody {...props} />);
    expect(hidden()).toBe(false);
    expect(screen.queryByLabelText("Loading comments")).toBeNull();
  });
});
