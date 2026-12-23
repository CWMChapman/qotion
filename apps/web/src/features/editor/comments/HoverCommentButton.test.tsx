// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { ThreadId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HoverCommentButton } from "./HoverCommentButton.tsx";

const threads = [ThreadId.parse("01950000-0000-7000-8000-000000000001")];

/** A toggle "t" holding a child "c", rendered around the hover layer. */
function hover(expanded: boolean, commented: ReadonlyMap<string, ThreadId[]>): void {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  // The child sits on a lower row than the toggle's own line.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = this.getAttribute("data-id") === "c" ? 40 : 0;
    return { top, bottom: top + 20, right: 500, left: 0 } as DOMRect;
  });
  const root = document.createElement("div");
  root.className = "collab-editor";
  root.innerHTML = `<div data-node-type="blockContainer" data-id="t"><div class="bn-toggle-frame">
    <button class="bn-toggle-button" aria-expanded="${expanded}"></button><div class="bn-toggle-slot"><div class="bn-block-content"></div>
    <div class="bn-block-group"><div data-node-type="blockContainer" data-id="c"></div></div></div></div></div>`;
  const host = root.appendChild(document.createElement("div"));
  document.body.append(root);
  render(<HoverCommentButton commented={commented} onComment={() => undefined} />, { container: host });
  fireEvent.mouseMove(root, { clientY: 10 });
}

const button = (): HTMLElement | null => screen.queryByRole("button", { name: "Comment on block" });

describe("HoverCommentButton", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("is hidden on a closed toggle that shows the count of a hidden child", () => {
    hover(false, new Map([["c", threads]]));
    expect(button()).toBeNull();
  });

  it("shows on an open toggle whose child has the thread", () => {
    hover(true, new Map([["c", threads]]));
    expect(button()).not.toBeNull();
  });
});
