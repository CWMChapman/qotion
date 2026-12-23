// @vitest-environment jsdom
import type { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";
import { barScrollMarginPlugin } from "./barScrollMargin.ts";

afterEach(() => document.body.replaceChildren());

describe("barScrollMarginPlugin", () => {
  it("reads the bar on every scroll, not once when the editor is made", () => {
    const plugin = barScrollMarginPlugin();
    const { props } = plugin;
    plugin.spec.view?.({ dom: document.body } as unknown as EditorView);
    expect(props.scrollThreshold).toBe(0);
    expect(props.scrollMargin).toBe(5);

    const bar = document.body.appendChild(document.createElement("div"));
    bar.className = "mobile-editor-bar";
    bar.getBoundingClientRect = () => ({ top: window.innerHeight - 49 }) as DOMRect;
    expect(props.scrollThreshold).toMatchObject({ bottom: 49 });
    expect(props.scrollMargin).toMatchObject({ bottom: 57 });
  });
});
