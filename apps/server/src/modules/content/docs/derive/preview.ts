import { ROW_PREVIEW_MAX_LINES, ROW_PREVIEW_TEXT_MAX, RowPreview, type DocBlock } from "@tn/core/contracts";
import { blockText, fileIdFromUrl, type MentionName } from "./block-text.ts";

type PreviewLine = NonNullable<RowPreview["lines"]>[number];

const anonymous: MentionName = () => "someone";
const EMPTY: RowPreview = { v: 1, kind: "empty" };

function clip(text: string): string {
  const cut = text.slice(0, ROW_PREVIEW_TEXT_MAX);
  // Never end on the first half of a surrogate pair.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** An empty to-do still draws its checkbox; any other block without text draws nothing. */
function lineOf(block: DocBlock, mention: MentionName): PreviewLine | null {
  const text = clip(blockText(block, mention).replace(/\s+/g, " ").trim());
  if (block.type === "checkListItem") return { type: "todo", text, checked: block.props?.checked === true };
  if (text === "") return null;
  if (block.type === "heading") return { type: "heading", text };
  if (block.type === "bulletListItem" || block.type === "numberedListItem") return { type: "bullet", text };
  return { type: "text", text };
}

/** Depth-first, document order. */
function* walk(blocks: readonly DocBlock[]): Generator<DocBlock> {
  for (const block of blocks) {
    yield block;
    yield* walk(block.children);
  }
}

/** Drops trailing lines until the stored value fits the contract (≤ 1 KB). */
function fitted(lines: PreviewLine[]): RowPreview {
  for (let count = lines.length; count > 0; count -= 1) {
    const parsed = RowPreview.safeParse({ v: 1, kind: "text", lines: lines.slice(0, count) });
    if (parsed.success) return parsed.data;
  }
  return EMPTY;
}

/** Card preview of a page body: its image when that comes first, else its first lines of text. */
export function buildRowPreview(blocks: readonly DocBlock[], mention: MentionName = anonymous): RowPreview {
  const lines: PreviewLine[] = [];
  for (const block of walk(blocks)) {
    if (block.type === "image" && lines.length === 0) {
      const fileId = fileIdFromUrl(block.props.url);
      if (fileId !== null) return { v: 1, kind: "image", fileId };
    }
    // An image's caption alone is not body text.
    const line = block.type === "image" ? null : lineOf(block, mention);
    if (line !== null) lines.push(line);
    if (lines.length === ROW_PREVIEW_MAX_LINES) break;
  }
  return fitted(lines);
}
