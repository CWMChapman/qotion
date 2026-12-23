// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAutoHeight } from "./useAutoHeight.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useAutoHeight", () => {
  it("fits on render, and from the observer only when the width changes", () => {
    let resize = (): void => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    const box = { width: 400, content: 40 };
    const element = document.createElement("textarea");
    Object.defineProperty(element, "clientWidth", { get: () => box.width });
    Object.defineProperty(element, "scrollHeight", { get: () => box.content });
    const ref = { current: element };
    renderHook(() => useAutoHeight(ref));
    expect(element.style.height).toBe("40px");

    // Same width (the observer saw the fit's own height change): left alone.
    box.content = 80;
    resize();
    expect(element.style.height).toBe("40px");

    box.width = 200;
    resize();
    expect(element.style.height).toBe("80px");
  });
});
