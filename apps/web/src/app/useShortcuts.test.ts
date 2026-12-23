// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useShortcuts } from "./useShortcuts.ts";

describe("useShortcuts", () => {
  it("leaves Cmd+K to whatever already claimed it", () => {
    const onSearch = vi.fn();
    renderHook(() => useShortcuts({ onSearch, onToggleSidebar: vi.fn(), onNewPage: vi.fn() }));
    const press = (claimed: boolean): void => {
      const event = new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true });
      if (claimed) event.preventDefault();
      document.body.dispatchEvent(event);
    };
    press(true);
    expect(onSearch).not.toHaveBeenCalled();
    press(false);
    expect(onSearch).toHaveBeenCalledOnce();
  });
});
