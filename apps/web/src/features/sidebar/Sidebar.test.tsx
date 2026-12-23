// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { Sidebar } from "./Sidebar.tsx";

// The tree store and the account context are mocked: this test covers the shell's markup and links.
vi.mock("../account/index.ts", () => ({
  AccountSwitcher: () => <button type="button" className="sb-switcher" title="Ada Workspace">Ada Workspace</button>,
  useAccount: () => ({
    accountIndex: 2,
    userId: "01950000-0000-7000-8000-000000000001",
    workspace: { id: "01950000-0000-7000-8000-000000000010", slug: "ada-1a2b", name: "Ada Workspace" },
  }),
  useAccountStore: (select: (state: { current: null; workspace: null }) => unknown) =>
    select({ current: null, workspace: null }),
}));

vi.mock("./store.ts", () => {
  const state = {
    teams: [
      { id: "01950000-0000-7000-8000-000000000020", name: "General", visibility: "open", kind: "team" },
      { id: "01950000-0000-7000-8000-000000000030", name: "Private", visibility: "private", kind: "personal" },
    ],
    pages: {},
    children: {},
    loading: false,
    loaded: true,
    error: null,
  };
  const actions = {
    setContext: vi.fn(),
    load: vi.fn(),
    create: vi.fn(),
    createTeam: vi.fn(),
    rename: vi.fn(),
    move: vi.fn(),
    trash: vi.fn(),
    reset: vi.fn(),
  };
  const EMPTY: readonly never[] = [];
  const selectors = {
    childrenOf: () => EMPTY,
    page: () => undefined,
  };
  return {
    sidebarStore: {
      getState: () => state,
      subscribe: () => () => undefined,
      actions,
      selectors,
    },
    sidebarActions: actions,
    sidebarSelectors: selectors,
  };
});

setupDom();

describe("Sidebar", () => {
  it("renders the workspace header, the top items and the team section from the URL workspace", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b/settings/appearance");
    render(<Sidebar onSearch={() => undefined} onCollapse={() => undefined} onNavigate={() => undefined} onNewPage={() => undefined} />);

    const sidebar = screen.getByRole("navigation", { name: "Sidebar" });
    expect(screen.getByTitle("Ada Workspace")).toBeTruthy();
    expect(screen.getByText("General")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Search/ })).toBeTruthy();

    const hrefs = Array.from(sidebar.querySelectorAll("a")).map((anchor) => anchor.getAttribute("href"));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toMatch(/^\/u\/2\/w\/ada-1a2b(\/|$|\?)/);
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/u/2/w/ada-1a2b/settings/appearance");
    expect(screen.getByRole("link", { name: "Trash" }).getAttribute("href")).toBe("/u/2/w/ada-1a2b/trash");
  });

  it("renders Inbox button and toggles the Inbox panel", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(<Sidebar onSearch={() => undefined} onCollapse={() => undefined} onNavigate={() => undefined} onNewPage={() => undefined} />);

    const inboxButton = screen.getByRole("button", { name: "Inbox" });
    expect(screen.queryByRole("complementary", { name: "Inbox" })).toBeNull();
    fireEvent.click(inboxButton);
    expect(screen.getByRole("complementary", { name: "Inbox" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close inbox" }));
    expect(screen.queryByRole("complementary", { name: "Inbox" })).toBeNull();
  });

  it("renders the personal team as a Private section above Teamspaces, outside the team list", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(<Sidebar onSearch={() => undefined} onCollapse={() => undefined} onNavigate={() => undefined} onNewPage={() => undefined} />);

    const section = screen.getByTestId("private-section");
    expect(within(section).getByText("Private")).toBeTruthy();
    expect(within(section).getByRole("button", { name: "New page in Private" })).toBeTruthy();

    const header = screen.getByText("Teamspaces");
    expect(section.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText("Private")).toHaveLength(1);
  });

  it("opens the New team popover from the Teamspaces header", () => {
    window.history.replaceState(null, "", "/u/2/w/ada-1a2b");
    render(<Sidebar onSearch={() => undefined} onCollapse={() => undefined} onNavigate={() => undefined} onNewPage={() => undefined} />);

    expect(screen.getByText("Teamspaces")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New team" }));
    expect(screen.getByText("New teamspace")).toBeTruthy();
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Visibility")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("New teamspace")).toBeNull();
  });
});
