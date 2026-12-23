// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { useStickyHeader } from "./useStickyHeader.ts";

setupDom();

function Header() {
  return <div ref={useStickyHeader()}>head</div>;
}

afterEach(() => vi.unstubAllGlobals());

describe("useStickyHeader", () => {
  it("pulls the header back when the table shrinks without a scroll", () => {
    let resized = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => (run(), 0));
    let bottom = 1000;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.textContent !== "head" || this.parentElement?.className !== "table") return new DOMRect(0, -600, 100, bottom + 600);
      const shift = Number(/-?\d+/.exec(this.style.transform)?.[0] ?? 0);
      return new DOMRect(0, -600 + shift, 100, 30);
    });
    const table = document.body.appendChild(document.createElement("div"));
    table.className = "table";
    const view = render(<Header />, { container: table });
    const head = view.getByText("head");
    expect(head.style.transform).toBe("translateY(600px)");

    bottom = -400;
    act(() => resized());
    expect(head.style.transform).toBe("translateY(170px)");

    view.unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.restoreAllMocks();
    table.remove();
  });
});
