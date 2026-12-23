// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installClickBelow } from "./surfaceKeys.ts";

afterEach(() => {
  document.body.replaceChildren();
});

it("ignores a click on a menu item that removed itself, and takes one on blank space", () => {
  document.body.innerHTML = `<div class="page"><div class="root"><div class="bn-editor"><div class="bn-block-group"></div></div>
    <div role="option">Emoji</div></div></div>`;
  const root = document.querySelector<HTMLElement>(".root")!;
  const page = document.querySelector<HTMLElement>(".page")!;
  const insertBlocks = vi.fn(() => []);
  const editor = { isEditable: true, document: [{ type: "heading" }], insertBlocks };
  installClickBelow(root, editor as unknown as Parameters<typeof installClickBelow>[1]);

  const item = document.querySelector<HTMLElement>("[role=option]")!;
  item.addEventListener("click", () => item.remove());
  item.dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: 100 }));
  expect(insertBlocks).not.toHaveBeenCalled();

  page.dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: 100 }));
  expect(insertBlocks).toHaveBeenCalledOnce();
});
