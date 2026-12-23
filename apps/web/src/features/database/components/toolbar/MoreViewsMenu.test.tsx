// @vitest-environment jsdom
import type { View, ViewId } from "@tn/core/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { databaseActions } from "../../store.ts";
import { MoreViewsMenu } from "./MoreViewsMenu.tsx";
import { fittingTabs } from "./useTabFit.ts";

setupDom();

const views = Array.from({ length: 9 }, (_, i) => ({ config: { id: `view-${i}`, name: `View ${i}`, type: "table" } }) as unknown as View);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MoreViewsMenu", () => {
  it("lists every view, checks the current one and filters by the search box", () => {
    const select = vi.fn();
    render(<MoreViewsMenu views={views} activeId={"view-2" as ViewId} hiddenCount={4} onSelectView={select} />);
    fireEvent.click(screen.getByRole("button", { name: "4 more…" }));
    expect(screen.getAllByRole("menuitem")).toHaveLength(9);
    expect(screen.getByRole("img", { name: "Current view" }).closest('[role="menuitem"]')?.textContent?.trim()).toBe("View 2");
    fireEvent.change(screen.getByRole("textbox", { name: "Search views" }), { target: { value: "view 7" } });
    fireEvent.click(screen.getByRole("menuitem"));
    expect(select).toHaveBeenCalledWith("view-7");
  });

  it("opens the first match on Enter and moves into the list on ArrowDown", () => {
    const select = vi.fn();
    render(<MoreViewsMenu views={views} activeId={"view-2" as ViewId} hiddenCount={4} onSelectView={select} />);
    fireEvent.click(screen.getByRole("button", { name: "4 more…" }));
    const input = screen.getByRole("textbox", { name: "Search views" });
    fireEvent.change(input, { target: { value: "view 7" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem"));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(select).toHaveBeenCalledWith("view-7");
  });

  it("keeps the active tab among those that fit", () => {
    expect(fittingTabs([100, 100, 100, 100], 300, 3)).toEqual([0, 3]);
    expect(fittingTabs([100, 100], 300, 0)).toEqual([0, 1]);
  });

  it("renders ReorderHandle when unfiltered, hides when searching or renaming, and moves on Alt+ArrowUp/Down", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    render(<MoreViewsMenu views={views} activeId={"view-2" as ViewId} hiddenCount={4} onSelectView={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "4 more…" }));

    expect(screen.getAllByRole("button", { name: /^Reorder / })).toHaveLength(9);

    // Alt+ArrowDown on View 1 menuitem moves it after View 2 and keeps focus
    const item1 = screen.getByRole("menuitem", { name: "View 1" });
    item1.focus();
    fireEvent.keyDown(item1, { key: "ArrowDown", altKey: true });
    expect(moveSpy).toHaveBeenCalledWith("view-1", "view-2");
    expect(document.activeElement).toBe(item1);

    // Alt+ArrowUp on View 1 handle moves it to first (null)
    moveSpy.mockClear();
    const handle1 = screen.getByRole("button", { name: "Reorder View 1" });
    handle1.focus();
    fireEvent.keyDown(handle1, { key: "ArrowUp", altKey: true });
    expect(moveSpy).toHaveBeenCalledWith("view-1", null);
    expect(document.activeElement).toBe(handle1);

    // Hides handles when filtering
    fireEvent.change(screen.getByRole("textbox", { name: "Search views" }), { target: { value: "view 7" } });
    expect(screen.queryAllByRole("button", { name: /^Reorder / })).toHaveLength(0);

    // Clear filter, then start renaming View 1 -> hides all handles
    fireEvent.change(screen.getByRole("textbox", { name: "Search views" }), { target: { value: "" } });
    expect(screen.getAllByRole("button", { name: /^Reorder / })).toHaveLength(9);
    fireEvent.click(screen.getByRole("button", { name: "Actions for View 1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.queryAllByRole("button", { name: /^Reorder / })).toHaveLength(0);
    raf.mockRestore();
  });
});
