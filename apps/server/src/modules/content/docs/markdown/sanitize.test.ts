import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOC_LIMITS, DocBlock } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { AppError } from "../../../../errors.ts";
import { markdownToBlocks } from "./convert.ts";
import { sanitizeBlocks } from "./sanitize.ts";

const goldenDir = join(dirname(fileURLToPath(import.meta.url)), "../__golden__/cases");

function loadGoldenBlocks(name: string): unknown {
  const raw = readFileSync(join(goldenDir, `${name}.json`), "utf8");
  return (JSON.parse(raw) as { blocks: unknown }).blocks;
}

describe("sanitizeBlocks & markdownToBlocks", () => {
  it("strips disallowed javascript: link hrefs while preserving link text", async () => {
    const fromMd = await markdownToBlocks("[Click me](javascript:alert(1))");
    expect(JSON.stringify(fromMd)).not.toContain("javascript:");
    expect(JSON.stringify(fromMd)).toContain("Click me");

    const fromGolden = sanitizeBlocks(loadGoldenBlocks("hostile-javascript-link"));
    expect(fromGolden).toHaveLength(1);
    expect(JSON.stringify(fromGolden)).not.toContain("javascript:");
    expect(JSON.stringify(fromGolden)).toContain("Click me");
  });

  it("drops raw HTML blocks and hostile inline HTML media", async () => {
    const fromMd = await markdownToBlocks(
      "<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<div>hello</div>",
    );
    const serialized = JSON.stringify(fromMd);
    expect(serialized).not.toContain("<script>");
    expect(serialized).not.toContain("onerror");
    expect(fromMd.every((b) => b.type !== "image")).toBe(true);

    const droppedHtmlBlock = sanitizeBlocks([
      { id: "html-1", type: "html", content: [{ type: "text", text: "<script>alert(1)</script>", styles: {} }], children: [] },
    ]);
    expect(droppedHtmlBlock).toEqual([]);
  });

  it("drops image and file blocks with http:// or data: URLs", async () => {
    const fromHttpMd = await markdownToBlocks("![tracker](http://evil.example/tracker.png)");
    expect(fromHttpMd).toEqual([]);

    const fromGoldenHttp = sanitizeBlocks(loadGoldenBlocks("hostile-foreign-http-image"));
    expect(fromGoldenHttp).toEqual([]);

    const fromDataMd = await markdownToBlocks("![xss](data:image/svg+xml;base64,PHN2Zz4=)");
    expect(fromDataMd).toEqual([]);

    const fromGoldenData = sanitizeBlocks(loadGoldenBlocks("hostile-data-url"));
    expect(fromGoldenData).toHaveLength(1);
    expect(fromGoldenData[0]?.type).toBe("paragraph");
    expect(JSON.stringify(fromGoldenData)).not.toContain("data:");
    expect(JSON.stringify(fromGoldenData)).toContain("Data link");

    const droppedFile = sanitizeBlocks([
      { id: "f-1", type: "file", props: { url: "http://evil.example/a.pdf", name: "a.pdf" }, children: [] },
    ]);
    expect(droppedFile).toEqual([]);
  });

  it("keeps allowed /api/v1/files/<id> and https:// media and http(s)/mailto links", async () => {
    const kept = sanitizeBlocks([
      {
        id: "img-ok",
        type: "image",
        props: { url: "/api/v1/files/01950000-0000-7000-8000-000000000010", caption: "ok" },
        children: [],
      },
      {
        id: "p-ok",
        type: "paragraph",
        content: [
          { type: "link", href: "https://example.com", content: [{ type: "text", text: "web", styles: {} }] },
          { type: "link", href: "mailto:hi@example.com", content: [{ type: "text", text: "mail", styles: {} }] },
        ],
        children: [],
      },
    ]);
    expect(kept).toHaveLength(2);
    for (const block of kept) {
      expect(DocBlock.safeParse(block).success).toBe(true);
    }
  });

  it("keeps a pageMention with a UUID pageId and drops any other", () => {
    const pageId = "01950000-0000-7000-8000-000000000002";
    const [block] = sanitizeBlocks([
      {
        id: "p",
        type: "paragraph",
        content: [
          { type: "pageMention", props: { pageId, extra: "x" } },
          { type: "pageMention", props: { pageId: "../etc" } },
          { type: "pageMention" },
        ],
        children: [],
      },
    ]);
    expect(block).toMatchObject({ content: [{ type: "pageMention", props: { pageId } }] });
    expect(JSON.stringify(block)).not.toContain("etc");
  });

  it("keeps a dateMention with a real day and drops any other", () => {
    const content = [{ type: "dateMention", props: { date: "2026-12-10" } }, { type: "dateMention", props: { date: "soon" } }];
    const [block] = sanitizeBlocks([{ id: "d", type: "paragraph", content, children: [] }]);
    expect(block).toMatchObject({ content: [content[0]] });
    expect(JSON.stringify(block)).not.toContain("soon");
  });

  it("normalizes Markdown tables into valid DocBlock shapes", async () => {
    const blocks = await markdownToBlocks("| A | B |\n| --- | --- |\n| [x](javascript:alert(1)) | ok |");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe("table");
    expect(JSON.stringify(blocks)).not.toContain("javascript:");
    expect(DocBlock.safeParse(blocks[0]).success).toBe(true);
  });

  it("refuses depth 60 with DOC_TOO_LARGE", () => {
    const deepBlocks = loadGoldenBlocks("hostile-deep-nesting");
    expect(() => sanitizeBlocks(deepBlocks)).toThrowError(AppError);
    try {
      sanitizeBlocks(deepBlocks);
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe("DOC_TOO_LARGE");
    }
  });

  it("refuses Markdown larger than DOC_LIMITS.maxMarkdownBytes with DOC_TOO_LARGE", async () => {
    const oversized = "a".repeat(DOC_LIMITS.maxMarkdownBytes + 1);
    await expect(markdownToBlocks(oversized)).rejects.toMatchObject({
      code: "DOC_TOO_LARGE",
    });
  });
});
