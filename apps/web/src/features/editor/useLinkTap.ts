// Touch taps in the editor: a body link opens the link sheet instead of navigating, the area around a to-do
// checkbox toggles it, and a tapped menu row stays inside the editor.
import { isAllowedHref } from "@tn/core/contracts";
import { useEffect } from "react";

export interface TapSurface {
  domElement: HTMLElement | undefined;
}

const CHECK_ITEM = '[data-content-type="checkListItem"] > div';

/**
 * A tapped menu row is gone before the page's click-below handler sees the click, which then reads it as blank
 * space and adds a paragraph. Stop it above the menu's own (portal) handlers.
 */
function keepMenuClick(target: Element): void {
  if (target.closest(".bn-suggestion-menu") === null) return;
  target.closest(".bn-container")?.addEventListener("click", (event) => event.stopPropagation(), { once: true });
}

/** An allowed link in the text; a refused href is left to the link guard. */
function bodyLink(target: Element): HTMLAnchorElement | null {
  const anchor = target.closest<HTMLAnchorElement>("a[href]");
  if (anchor === null || anchor.closest(".bn-inline-content") === null) return null;
  return isAllowedHref(anchor.getAttribute("href") ?? "") ? anchor : null;
}

function onTap(event: MouseEvent, root: HTMLElement, onLinkTap: (anchor: HTMLAnchorElement) => void): void {
  const { target } = event;
  if (!(target instanceof Element)) return;
  keepMenuClick(target);
  if (!root.contains(target)) return;
  // The box's 44px hit area belongs to its wrapper (a checkbox takes no ::after).
  if (target.matches(CHECK_ITEM)) {
    target.querySelector<HTMLInputElement>(":scope > input")?.click();
    return;
  }
  const anchor = bodyLink(target);
  if (anchor === null) return;
  event.preventDefault();
  event.stopPropagation();
  onLinkTap(anchor);
}

/** Listens at the document, capturing, so it runs before the surface's open-on-click and survives view remounts. */
export function installLinkTap(editor: TapSurface, onLinkTap: (anchor: HTMLAnchorElement) => void): () => void {
  const listener = (event: MouseEvent): void => {
    const root = editor.domElement;
    if (root !== undefined) onTap(event, root, onLinkTap);
  };
  // BlockNote's link mark opens a tab from ProseMirror's own click, which starts at `mousedown`. The native caret
  // placement still happens: only ProseMirror is kept from seeing the press.
  const holdMouseDown = (event: MouseEvent): void => {
    const { target } = event;
    if (target instanceof Element && editor.domElement?.contains(target) === true && bodyLink(target) !== null) event.stopPropagation();
  };
  document.addEventListener("mousedown", holdMouseDown, true);
  document.addEventListener("click", listener, true);
  return () => {
    document.removeEventListener("mousedown", holdMouseDown, true);
    document.removeEventListener("click", listener, true);
  };
}

export function useLinkTap(editor: TapSurface, onLinkTap: (anchor: HTMLAnchorElement) => void): void {
  useEffect(() => installLinkTap(editor, onLinkTap), [editor, onLinkTap]);
}
