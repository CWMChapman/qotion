// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { Menu, MenuItem } from "./Menu.tsx";
import { Popover, useAnchor } from "./Popover.tsx";

setupDom();

function Harness({ onSecond }: { onSecond: () => void }) {
  const menu = useAnchor();
  return (
    <>
      <button type="button" onClick={menu.toggle}>
        Open
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close}>
          <Menu>
            <MenuItem>First</MenuItem>
            <MenuItem disabled>Off</MenuItem>
            <MenuItem onSelect={onSecond}>Second</MenuItem>
          </Menu>
        </Popover>
      )}
    </>
  );
}

describe("Menu keyboard", () => {
  it("focuses the first item, moves past disabled ones, traps Tab and returns focus on Escape", async () => {
    render(<Harness onSecond={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Open" });
    trigger.focus();
    fireEvent.click(trigger);
    const first = screen.getByRole("menuitem", { name: "First" });
    const second = screen.getByRole("menuitem", { name: "Second" });
    expect(document.activeElement).toBe(first);

    const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
    press("ArrowDown");
    expect(document.activeElement).toBe(second);
    press("Tab");
    expect(document.activeElement).toBe(first);
    press("End");
    expect(document.activeElement).toBe(second);
    press("Home");
    expect(document.activeElement).toBe(first);
    press("ArrowUp");
    expect(document.activeElement).toBe(second);

    await act(async () => {
      press("Escape");
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
