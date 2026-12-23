// Where a block's first line sits, so a margin icon can be centred on it.
import type { AnchorRect } from "./rangeChannel.ts";

const MEDIA = "img, video";
const DATABASE_TITLE = ".database-view-title, .database-view-link, .database-view-chip";
// Half of the 24px body line: where a first text line would be centred beside a media block.
const MEDIA_LINE = 24;

const box = (top: number, height: number): AnchorRect => ({ top, bottom: top + height, centerY: top + height / 2 });

function firstCharRect(element: Element): DOMRect | undefined {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    if (text.trim() === "") continue;
    const range = element.ownerDocument.createRange();
    range.setStart(node, 0);
    range.setEnd(node, String.fromCodePoint(text.codePointAt(0) ?? 0).length);
    return range.getClientRects?.()[0];
  }
  return undefined;
}

/** The first character's rect; an empty element answers with its own top and computed line height. */
function textLine(element: Element): AnchorRect {
  const rect = firstCharRect(element);
  if (rect && rect.height > 0) return box(rect.top, rect.height);
  const style = getComputedStyle(element);
  const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 16) * 1.5;
  return box(element.getBoundingClientRect().top + (parseFloat(style.paddingTop) || 0), lineHeight);
}

/** The first line of the block's own content (never of its nested blocks), in client coordinates. */
export function firstLineBox(block: Element): AnchorRect {
  // Document order puts the block's own content before its child group.
  const content = block.querySelector(".bn-block-content") ?? block;
  const media = content.querySelector(MEDIA);
  const inline = content.querySelector(".bn-inline-content");
  if (media && !inline) return box(media.getBoundingClientRect().top, MEDIA_LINE);
  const cell = content.querySelector("td, th");
  // A database title is edited in a field: it has no text nodes, and its text sits at the field's centre.
  const field = content.querySelector(".database-view-title input");
  if (!cell && field) {
    const { top, height } = field.getBoundingClientRect();
    return box(top, height);
  }
  const own = cell ?? content.querySelector(DATABASE_TITLE) ?? inline;
  return textLine(own ?? content);
}
