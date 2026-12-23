// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstLineBox } from "./firstLine.ts";

const rect = (top: number, height: number): DOMRect => ({ top, height, bottom: top + height }) as DOMRect;

/** jsdom has no layout: elements answer their `data-top`, a range answers its text's parent. */
function block(html: string): Element {
  document.body.innerHTML = `<div data-node-type="blockContainer">${html}</div>`;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return rect(Number(this.getAttribute("data-top") ?? 0), 100);
  });
  Range.prototype.getClientRects = function (this: Range) {
    const parent = this.startContainer.parentElement;
    return [rect(Number(parent?.getAttribute("data-top") ?? 0), Number(parent?.getAttribute("data-line") ?? 24))] as unknown as DOMRectList;
  };
  const found = document.body.firstElementChild;
  if (!found) throw new Error("no block");
  return found;
}

const content = (inner: string): string => `<div class="bn-block-content">${inner}</div>`;
const centre = (html: string): number => firstLineBox(block(html)).centerY;

describe("firstLineBox", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, "getClientRects");
  });

  it("centres on the first character of the block's own text", () => {
    expect(centre(content('<h1 class="bn-inline-content" data-top="40" data-line="36">Title</h1>'))).toBe(58);
    const nested = `${content('<p class="bn-inline-content" data-top="10">a</p>')}<div class="bn-block-group">${content('<p data-top="90">b</p>')}</div>`;
    expect(centre(nested)).toBe(22);
    expect(centre(content('<select><option data-top="1">ts</option></select><pre><code class="bn-inline-content" data-top="50">x</code></pre>'))).toBe(62);
  });

  it("uses the first cell of a table, the title of a database and the top of an image", () => {
    expect(centre(content('<table><tbody><tr><td><p data-top="20">a</p></td><td><p data-top="70">b</p></td></tr></tbody></table>'))).toBe(32);
    expect(centre(content('<div data-top="5"><h2 class="database-view-title" data-top="30" data-line="30">Tasks</h2></div>'))).toBe(45);
    // The editable title is a field with no text nodes: its own box counts (the stub's height is 100).
    expect(centre(content('<h2 class="database-view-title" data-top="30"><input data-top="40" value="Plans"></h2>'))).toBe(90);
    expect(centre(content('<img data-top="100">'))).toBe(112);
  });

  it("falls back to the line height of an empty block", () => {
    expect(centre(content('<p class="bn-inline-content" data-top="10" style="line-height: 20px"></p>'))).toBe(20);
  });
});
