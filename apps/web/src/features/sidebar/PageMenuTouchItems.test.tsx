// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageId } from "@tn/core/contracts";
import { Menu } from "../../common/ui/index.ts";
import { setupDom } from "../../test/dom.ts";
import { PageMenuTouchItems } from "./PageMenuTouchItems.tsx";

setupDom();

const ids = vi.hoisted(() => [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}` as PageId));
const actions = vi.hoisted(() => ({ move: vi.fn(), reorderFavorite: vi.fn() }));

vi.mock("./store.ts", () => {
  const pages = Object.fromEntries(ids.map((id) => [id, { id, teamId: "team", parentType: "team", parentPageId: null }]));
  const state = { pages, databaseIds: {}, favorites: ids.map((pageId) => ({ pageId })) };
  const none: PageId[] = [];
  return {
    sidebarStore: { getState: () => state, subscribe: () => () => undefined },
    sidebarActions: actions,
    // A tree page's siblings are all three; nothing has children.
    sidebarSelectors: { childrenOf: (_: unknown, parent: { id?: PageId }) => (parent.id === undefined ? none : ids) },
  };
});

const [a, b, c] = ids as [PageId, PageId, PageId];

function renderItems(pageId: PageId, favorite: boolean): void {
  render(
    <Menu>
      <PageMenuTouchItems pageId={pageId} workspace={null} favorite={favorite} onClose={() => undefined} />
    </Menu>,
  );
}

const item = (name: string): HTMLElement => screen.getByRole("menuitem", { name });
const isDisabled = (name: string): boolean => item(name).hasAttribute("disabled") || item(name).getAttribute("aria-disabled") === "true";

/** [page, direction, the id it then follows] */
const moves = [
  [a, "Move down", b],
  [b, "Move up", null],
  [b, "Move down", c],
  [c, "Move up", a],
] as const;

describe.each([false, true])("PageMenuTouchItems Move up/down (favorite: %s)", (favorite) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(moves)("%s '%s' follows %s", (pageId, direction, afterId) => {
    renderItems(pageId, favorite);
    fireEvent.click(item(direction));
    if (favorite) expect(actions.reorderFavorite).toHaveBeenCalledWith(pageId, afterId);
    else expect(actions.move).toHaveBeenCalledWith(pageId, { teamId: "team", parentPageId: null, afterId });
  });

  it.each([
    [a, "Move up", "Move down"],
    [c, "Move down", "Move up"],
  ])("%s has '%s' disabled", (pageId, off, on) => {
    renderItems(pageId, favorite);
    expect(isDisabled(off)).toBe(true);
    expect(isDisabled(on)).toBe(false);
  });
});
