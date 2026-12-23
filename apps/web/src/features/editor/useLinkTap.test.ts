// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installLinkTap } from "./useLinkTap.ts";

function setup(html: string) {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  const onLink = vi.fn();
  const uninstall = installLinkTap({ domElement: root }, onLink);
  return { root, onLink, uninstall };
}

const click = (el: Element) => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("installLinkTap", () => {
  it("takes over an allowed body link and nothing else", () => {
    const { root, onLink, uninstall } = setup(
      '<p class="bn-inline-content"><a href="https://example.org">a</a></p><a href="https://example.org">chrome</a>',
    );
    const [inline, chrome] = root.querySelectorAll("a");
    const bubbled = vi.fn();
    root.addEventListener("click", bubbled);
    expect(click(inline!).defaultPrevented).toBe(true);
    expect(onLink).toHaveBeenCalledWith(inline);
    expect(bubbled).not.toHaveBeenCalled();
    expect(click(chrome!).defaultPrevented).toBe(false);
    uninstall();
    expect(click(inline!).defaultPrevented).toBe(false);
  });

  it("keeps a body link's mousedown from ProseMirror, but not a chrome link's", () => {
    const { root, uninstall } = setup(
      '<p class="bn-inline-content"><a href="https://example.org">a</a></p><a href="https://example.org">chrome</a>',
    );
    const [inline, chrome] = root.querySelectorAll("a");
    const bubbled = vi.fn();
    root.addEventListener("mousedown", bubbled);
    inline!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(bubbled).not.toHaveBeenCalled();
    chrome!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(bubbled).toHaveBeenCalledTimes(1);
    uninstall();
  });

  it("stops a tapped menu row's click at the editor container", () => {
    const { uninstall } = setup("");
    document.body.innerHTML = '<div id="page"><div class="bn-container"><div class="bn-suggestion-menu"><button></button></div></div></div>';
    const outside = vi.fn();
    document.getElementById("page")!.addEventListener("click", outside);
    click(document.querySelector("button")!);
    expect(outside).not.toHaveBeenCalled();
    uninstall();
  });

  it("toggles a to-do from the area around its box", () => {
    const { root, uninstall } = setup('<div data-content-type="checkListItem"><div><input type="checkbox"></div></div>');
    click(root.querySelector('[data-content-type="checkListItem"] > div')!);
    expect(root.querySelector("input")!.checked).toBe(true);
    uninstall();
  });
});
