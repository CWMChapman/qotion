// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { Popover } from "./Popover.tsx";

setupDom();

function scrollingAnchor() {
  const scroller = document.createElement("div");
  const anchor = document.createElement("div");
  scroller.append(anchor);
  document.body.append(scroller);
  let y = 100;
  anchor.getBoundingClientRect = () => new DOMRect(40, y, 80, 20);
  scroller.getBoundingClientRect = () => new DOMRect(0, 50, 400, 300);
  return { scroller, anchor, moveTo: (next: number) => (y = next) };
}

describe("Popover", () => {
  const attached: HTMLElement[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const node of attached.splice(0)) node.remove();
  });

  it("follows its anchor in a scrolled container and closes once the anchor scrolls out of view", () => {
    const { scroller, anchor, moveTo } = scrollingAnchor();
    const onClose = vi.fn();
    render(
      <Popover anchor={anchor} onClose={onClose}>
        body
      </Popover>,
    );
    const popover = screen.getByText("body");
    expect(popover.style.top).toBe("124px");

    moveTo(80);
    fireEvent.scroll(scroller);
    expect(popover.style.top).toBe("104px");
    expect(onClose).not.toHaveBeenCalled();

    moveTo(10);
    fireEvent.scroll(scroller);
    expect(onClose).toHaveBeenCalledTimes(1);
    scroller.remove();
  });

  it("goes above a line it has no room under, never over it", () => {
    vi.stubGlobal("innerHeight", 800);
    render(
      <Popover anchor={null} point={{ x: 10, y: 540, height: 24 }} onClose={vi.fn()}>
        menu
      </Popover>,
    );
    // 224px under the line is too little: the menu (300px in jsdom) ends 4px above its top.
    expect(screen.getByText("menu").style.top).toBe("236px");
  });

  it("swallows the click that dismisses it, and only that one", () => {
    const onClose = vi.fn();
    const underneath = vi.fn();
    render(
      <>
        <button type="button" onClick={underneath}>
          row
        </button>
        <Popover anchor={null} point={{ x: 1, y: 1 }} onClose={onClose}>
          body
        </Popover>
      </>,
    );
    const row = screen.getByRole("button", { name: "row" });
    fireEvent.pointerDown(row);
    fireEvent.click(row);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(underneath).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(underneath).toHaveBeenCalledTimes(1);
  });

  it("is a sheet with a scrim on a phone, and stays an anchored popover when asked to", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const anchor = document.createElement("button");
    document.body.append(anchor);
    attached.push(anchor);
    const sheet = render(
      <Popover anchor={anchor} onClose={vi.fn()}>
        body
      </Popover>,
    );
    expect(screen.getByText("body").className).toContain("popover--sheet");
    expect(document.querySelector(".sheet-scrim")).not.toBeNull();
    sheet.unmount();

    render(
      <Popover anchor={anchor} onClose={vi.fn()} mobile="anchored">
        bubble
      </Popover>,
    );
    expect(screen.getByText("bubble").className).not.toContain("popover--sheet");
    expect(screen.getByText("bubble").style.width).toBe("260px");
    expect(document.querySelector(".sheet-root:not(.sheet-root--leaving)")).toBeNull();
  });
});
