import { describe, expect, it } from "vitest";
import {
  DocBlock,
  FileId,
  ROW_PREVIEW_MAX_BYTES,
  ROW_PREVIEW_MAX_LINES,
  ROW_PREVIEW_TEXT_MAX,
  RowPreview,
} from "@tn/core/contracts";
import { buildRowPreview } from "./preview.ts";

const FILE_ID = FileId.parse("01950000-0000-7000-8000-000000000099");

let n = 0;
const block = (input: Record<string, unknown>): DocBlock => DocBlock.parse({ id: `b${n++}`, children: [], ...input });
const inline = (text: string) => (text === "" ? [] : [{ type: "text", text, styles: {} }]);
const textBlock = (type: string, text: string, props?: Record<string, unknown>) =>
  block({ type, content: inline(text), ...(props === undefined ? {} : { props }) });
const image = (url: string, caption = "") => block({ type: "image", props: { url, caption } });

describe("buildRowPreview", () => {
  it("maps paragraphs, headings, bullets and to-dos in document order, keeping an empty to-do", () => {
    const preview = buildRowPreview([
      textBlock("heading", "Plan", { level: 1 }),
      textBlock("paragraph", ""),
      textBlock("checkListItem", "done", { checked: true }),
      textBlock("checkListItem", "", { checked: false }),
      block({ type: "bulletListItem", content: inline("outer"), children: [textBlock("paragraph", "inner")] }),
    ]);
    expect(preview.kind).toBe("text");
    expect(preview.lines).toEqual([
      { type: "heading", text: "Plan" },
      { type: "todo", text: "done", checked: true },
      { type: "todo", text: "", checked: false },
      { type: "bullet", text: "outer" },
      { type: "text", text: "inner" },
    ]);
  });

  it("uses an uploaded image that comes first; a later or external image is not the preview", () => {
    const url = `/api/v1/files/${FILE_ID}`;
    expect(buildRowPreview([textBlock("paragraph", ""), image(url)])).toEqual({ v: 1, kind: "image", fileId: FILE_ID });
    expect(buildRowPreview([textBlock("paragraph", "first"), image(url, "caption")]).lines).toEqual([
      { type: "text", text: "first" },
    ]);
    expect(buildRowPreview([image("https://example.test/a.png", "caption")])).toEqual({ v: 1, kind: "empty" });
  });

  it("is empty for a blank body", () => {
    expect(buildRowPreview([])).toEqual({ v: 1, kind: "empty" });
    expect(buildRowPreview([textBlock("paragraph", ""), block({ type: "divider" })])).toEqual({ v: 1, kind: "empty" });
  });

  it("caps lines, line length and total size", () => {
    const many = buildRowPreview(Array.from({ length: 20 }, (_, i) => textBlock("paragraph", `line ${i}`)));
    expect(many.lines).toHaveLength(ROW_PREVIEW_MAX_LINES);

    const long = buildRowPreview([textBlock("paragraph", `${"a".repeat(ROW_PREVIEW_TEXT_MAX - 1)}😀tail`)]);
    expect(long.lines?.[0]?.text).toBe("a".repeat(ROW_PREVIEW_TEXT_MAX - 1));

    const wide = buildRowPreview(Array.from({ length: 8 }, () => textBlock("paragraph", "漢".repeat(200))));
    expect(RowPreview.safeParse(wide).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(wide), "utf8")).toBeLessThanOrEqual(ROW_PREVIEW_MAX_BYTES);
    expect(wide.lines?.length).toBeGreaterThan(0);
    expect(wide.lines?.length).toBeLessThan(ROW_PREVIEW_MAX_LINES);
  });
});
