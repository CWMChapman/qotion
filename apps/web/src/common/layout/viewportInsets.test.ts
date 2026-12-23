import { describe, expect, it } from "vitest";
import { startViewportInsets } from "./viewportInsets.ts";

function fakeWindow() {
  const props = new Map<string, string>();
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
  let writes = 0;
  const setProperty = (k: string, v: string) => {
    writes += 1;
    props.set(k, v);
  };
  const attributes = new Set<string>();
  const documentElement = {
    clientHeight: 844,
    style: { setProperty },
    toggleAttribute: (name: string, on: boolean) => (on ? attributes.add(name) : attributes.delete(name)),
  };
  const win = Object.assign(new EventTarget(), {
    innerHeight: 844,
    visualViewport: viewport,
    document: { documentElement },
  });
  return { win: win as unknown as Window, viewport, props, attributes, documentElement, writes: () => writes };
}

describe("startViewportInsets", () => {
  it("writes the keyboard height and visible height, and stops after cleanup", () => {
    const { win, viewport, props } = fakeWindow();
    const stop = startViewportInsets(win);
    expect(props.get("--kb-inset")).toBe("0px");
    expect(props.get("--vvh")).toBe("844px");

    viewport.height = 544;
    viewport.dispatchEvent(new Event("resize"));
    expect(props.get("--kb-inset")).toBe("300px");
    expect(props.get("--vvh")).toBe("544px");

    stop();
    viewport.height = 844;
    viewport.dispatchEvent(new Event("resize"));
    expect(props.get("--kb-inset")).toBe("300px");
  });

  it("marks <html> while the keyboard is up", () => {
    const { win, viewport, attributes } = fakeWindow();
    const stop = startViewportInsets(win);
    viewport.height = 764;
    viewport.dispatchEvent(new Event("resize"));
    expect(attributes.has("data-kb-open")).toBe(false);
    viewport.height = 544;
    viewport.dispatchEvent(new Event("resize"));
    expect(attributes.has("data-kb-open")).toBe(true);
    viewport.height = 844;
    viewport.dispatchEvent(new Event("resize"));
    expect(attributes.has("data-kb-open")).toBe(false);
    stop();
  });

  it("reports no inset when the layout viewport shrank with the keyboard", () => {
    const { win, viewport, props, documentElement } = fakeWindow();
    documentElement.clientHeight = 544;
    viewport.height = 544;
    const stop = startViewportInsets(win);
    expect(props.get("--kb-inset")).toBe("0px");
    stop();
  });

  it("reports no keyboard when pinch-zoomed", () => {
    const { win, viewport, props } = fakeWindow();
    Object.assign(viewport, { height: 422, scale: 2 });
    const stop = startViewportInsets(win);
    expect(props.get("--kb-inset")).toBe("0px");
    stop();
  });

  it("writes only when a value changes", () => {
    const { win, viewport, writes } = fakeWindow();
    const stop = startViewportInsets(win);
    viewport.dispatchEvent(new Event("scroll"));
    viewport.dispatchEvent(new Event("scroll"));
    expect(writes()).toBe(2);
    stop();
  });

  it("does nothing without visualViewport", () => {
    const stop = startViewportInsets({ visualViewport: null } as unknown as Window);
    expect(stop).toBeTypeOf("function");
    stop();
  });
});
