// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { MoveToPicker } from "./MoveToPicker.tsx";

setupDom();

const fixtures = vi.hoisted(() => {
  const team = "01950000-0000-7000-8000-000000000020";
  const parent = "00000000-0000-4000-8000-000000000001";
  const child = "00000000-0000-4000-8000-000000000002";
  const other = "00000000-0000-4000-8000-000000000003";
  const page = (id: string, title: string, parentPageId: string | null) => ({
    id, title, teamId: team, parentPageId, parentType: parentPageId === null ? "team" : "page", icon: null, position: "a0", version: 1,
  });
  const state = {
    teams: [{ id: team, name: "General", visibility: "open", kind: "team" }],
    pages: { [parent]: page(parent, "Parent", null), [child]: page(child, "Child", parent), [other]: page(other, "Other", null) },
    children: { [`team:${team}`]: [parent, other], [`page:${parent}`]: [child] },
    databaseIds: {},
  };
  return { team, parent, child, other, state };
});

const move = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("./useStore.ts", () => ({ useSidebar: (select: (s: unknown) => unknown) => select(fixtures.state) }));
vi.mock("./store.ts", () => ({ sidebarActions: { move } }));

function open(): HTMLElement {
  render(<MoveToPicker pageId={fixtures.child as never} onBack={() => undefined} onClose={() => undefined} />);
  return screen.getByRole("searchbox", { name: "Filter destinations" });
}

describe("MoveToPicker", () => {
  beforeEach(() => move.mockClear());

  it("disables the current parent and sends no move for it", () => {
    const input = open();
    const current = screen.getByRole("menuitem", { name: "Parent" });
    expect(current.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(current);
    fireEvent.change(input, { target: { value: "Parent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(move).not.toHaveBeenCalled();
  });

  it("steps over the current parent, and does not start on it", () => {
    const input = open();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Other" }).getAttribute("aria-selected")).toBe("true");

    // "r" matches Parent (current) and Other: the highlight starts past Parent.
    fireEvent.change(input, { target: { value: "r" } });
    expect(screen.getByRole("menuitem", { name: "Parent" }).getAttribute("aria-selected")).toBe("false");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(move).toHaveBeenCalledOnce();
  });

  it("moves the highlight with the arrows, wrapping, and picks it with Enter", () => {
    const input = open();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getByRole("menuitem", { name: "Other" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(move).toHaveBeenCalledWith(fixtures.child, { teamId: fixtures.team, parentPageId: fixtures.other, afterId: null });
  });
});
