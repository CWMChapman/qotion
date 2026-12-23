// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Menu, MenuItem } from "../../../common/ui/index.ts";
import { setupDom } from "../../../test/dom.ts";
import { moveMenuFocus } from "../menuKeys.ts";
import { MenuSwitchItem } from "./MenuSwitchItem.tsx";

setupDom();

describe("page menu keyboard", () => {
  it("reaches the switches with ArrowDown and moves on past them", () => {
    render(
      <div onKeyDownCapture={moveMenuFocus}>
        <Menu>
          <MenuItem>Move to…</MenuItem>
          <MenuSwitchItem icon={null} label="Small text" checked={false} onToggle={() => {}} />
          <MenuSwitchItem icon={null} label="Full width" checked={false} onToggle={() => {}} />
          <MenuItem>Activity</MenuItem>
        </Menu>
      </div>,
    );
    const press = (): void => void fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowDown" });
    press();
    press();
    expect(document.activeElement).toBe(screen.getByRole("switch", { name: "Full width" }));
    press();
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Activity" }));
  });
});
