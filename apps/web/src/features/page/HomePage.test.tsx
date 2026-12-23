// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { setupDom } from "../../test/dom.ts";
import { recordRecentPage } from "../search/index.ts";
import { recentsKey } from "../search/index.ts";
import { sidebarStore } from "../sidebar/index.ts";
import { HomePage } from "./HomePage.tsx";
import { onNewPageRequest } from "./newPageRequest.ts";

const ids = vi.hoisted(() => ({
  user: "01950000-0000-7000-8000-000000000001",
  ws: "01950000-0000-7000-8000-000000000010",
  gone: "01950000-0000-7000-8000-000000000103",
}));

vi.mock("../account/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAccount: () => ({ accountIndex: 0, userId: ids.user, workspace: { id: ids.ws, slug: "ada" } }),
}));
vi.mock("../../common/api/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: () => ({
    client: {
      get: (path: string) =>
        path.endsWith(ids.gone)
          ? Promise.reject(new ApiError("NOT_FOUND", "gone", { status: 404 }))
          : Promise.resolve({
              page: { trashedAt: null, icon: /30\d$/.test(path) ? null : "🌵", title: path.endsWith("101") ? "First" : "Second" },
              breadcrumbs: [],
            }),
    },
  }),
}));

vi.mock("../../common/realtime/index.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSocket: () => ({ subscribe: () => () => undefined }),
}));

describe("HomePage", () => {
  setupDom();
  afterEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  const visit = (id: string, title: string) =>
    recordRecentPage({
      userId: UserId.parse(ids.user),
      workspaceId: WorkspaceId.parse(ids.ws),
      pageId: PageId.parse(id),
      title,
    });
  const cardTitles = (root: HTMLElement) =>
    [...root.querySelectorAll(".home-card-title")].map((node) => node.textContent);

  it("shows the stored recents, newest first, without deleted pages, and names the tab", async () => {
    visit("01950000-0000-7000-8000-000000000101", "First");
    visit(ids.gone, "Gone");
    visit("01950000-0000-7000-8000-000000000102", "Second");

    const view = render(<HomePage />);

    await screen.findByText("First");
    expect(cardTitles(view.container)).toEqual(["Second", "First"]);
    expect(screen.getAllByText("🌵")).toHaveLength(2);
    expect(document.title).toBe("Home");
    view.unmount();
    expect(document.title).toBe("Qotion");
  });

  it("shows a page visited while Home is open, at the top", async () => {
    visit("01950000-0000-7000-8000-000000000101", "First");
    const view = render(<HomePage />);
    await screen.findByText("First");

    act(() => visit("01950000-0000-7000-8000-000000000102", "Second"));

    await screen.findByText("Second");
    expect(cardTitles(view.container)).toEqual(["Second", "First"]);
  });

  it("starts the card row at the left again when a card is added ahead of it", async () => {
    visit("01950000-0000-7000-8000-000000000101", "First");
    const view = render(<HomePage />);
    await screen.findByText("First");
    const row = () => view.container.querySelector(".home-cards") as HTMLElement;
    row().scrollLeft = 70;

    act(() => visit("01950000-0000-7000-8000-000000000102", "Second"));

    await screen.findByText("Second");
    expect(row().scrollLeft).toBe(0);
  });

  it.each([
    [4, "Good evening"],
    [5, "Good morning"],
    [12, "Good afternoon"],
    [17, "Good evening"],
  ])("greets by the local hour (%i:00)", (hour, text) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, hour));
    render(<HomePage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(text);
  });

  it("offers a way to get started, and no recents section, when nothing was visited", async () => {
    const asked = vi.fn();
    const off = onNewPageRequest(asked);
    render(<HomePage />);

    // A browser with no visits asks for the recently edited pages first; there are none.
    expect(await screen.findByText("Get started")).toBeTruthy();
    expect(screen.queryByText("Recently visited")).toBeNull();
    // jsdom is not a Mac, so the hints are the Ctrl forms of the real shortcuts.
    expect([...document.querySelectorAll(".home-start__keys")].map((node) => node.textContent)).toEqual([
      "Ctrl+Shift+N",
      "Ctrl+K",
    ]);
    expect(screen.getByRole("link", { name: /Choose a theme/ }).getAttribute("href")).toMatch(/settings\/appearance$/);
    fireEvent.click(screen.getByRole("button", { name: /New page/ }));
    expect(asked).toHaveBeenCalledOnce();
    off();
  });

  it("dates each card, and leaves the time out when it is unknown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 11, 10, 15).getTime();
    vi.setSystemTime(now);
    const ago = [0, 5 * 60_000, 4 * 3_600_000, 24 * 3_600_000, 3 * 86_400_000, 14 * 86_400_000, 40 * 86_400_000];
    const stored = [...ago.map((age) => now - age), undefined].map((visitedAt, i) => ({
      workspaceId: ids.ws,
      pageId: `01950000-0000-7000-8000-00000000020${i}`,
      title: `P${i}`,
      visitedAt,
    }));
    localStorage.setItem(recentsKey(UserId.parse(ids.user)), JSON.stringify(stored));
    const view = render(<HomePage />);

    const metas = () => [...view.container.querySelectorAll(".home-card__meta")].map((node) => node.textContent);
    await waitFor(() => expect(metas()).toEqual(["Just now", "5m ago", "4h ago", "Yesterday", "3d ago", "2w ago", "Oct 31"]));
    expect(view.container.querySelectorAll(".home-card")).toHaveLength(8);
    expect(screen.queryByText("Get started")).toBeNull();
  });

  it("shows a page or database icon on a card whose entry has no emoji", async () => {
    const page = "01950000-0000-7000-8000-000000000301";
    const database = "01950000-0000-7000-8000-000000000302";
    const state = sidebarStore.getState();
    const spy = vi
      .spyOn(sidebarStore, "getState")
      .mockReturnValue({ ...state, databaseIds: { [PageId.parse(database)]: true as const } });
    visit(database, "Table");
    visit(page, "Plain");

    const view = render(<HomePage />);
    await waitFor(() => expect(view.container.querySelectorAll(".home-card__icon")).toHaveLength(2));

    const icons = [...view.container.querySelectorAll(".home-card__icon")];
    expect(icons).toHaveLength(2);
    for (const icon of icons) {
      expect(icon.querySelector("svg")).not.toBeNull();
      expect(icon.textContent).toBe("");
    }
    expect(icons[0]?.innerHTML).not.toBe(icons[1]?.innerHTML);
    spy.mockRestore();
  });
});
