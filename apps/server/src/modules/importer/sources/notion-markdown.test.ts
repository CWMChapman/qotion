import { createHash } from "node:crypto";
import type { ImportBlock } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { notionMarkdownToBlocks } from "./notion-markdown.ts";

const NOTION_URL = "https://prod-files-secure.s3.us-west-2.amazonaws.com/abc/diagram.png?X-Amz-Signature=REDACTED";
const sha1 = (s: string): string => createHash("sha1").update(s).digest("hex");

const para = (text: string): ImportBlock => ({ type: "paragraph", content: [{ type: "text", text }] });
const empty: ImportBlock = { type: "paragraph", content: [] };

const cases: Array<{ name: string; md: string; blocks: ImportBlock[] }> = [
  { name: "empty paragraph tags", md: "a\n\n<p />\n<p/>\n<empty-block/>", blocks: [para("a"), empty, empty, empty] },
  { name: "paragraph wrapper tags", md: "<p>\nbody\n</p>\n<p>one line</p>", blocks: [para("body"), para("one line")] },
  { name: "indented paragraph wrappers", md: "  <p>indented</p>\n\t<p>child</p>", blocks: [para("  indented"), para("\tchild")] },
  { name: "an empty paragraph pair is an empty paragraph", md: "<p></p>", blocks: [empty] },
  {
    name: "a one-line triple-backtick span does not open a fence",
    md: "```x```\n<p>after</p>\n```\n<p>code</p>\n```",
    blocks: [
      { type: "paragraph", content: [{ type: "text", text: "x", code: true }] },
      para("after"),
      empty,
      para("<p>code</p>"),
      empty,
    ],
  },
  { name: "two paragraphs on one line", md: "<p>a</p> <p>b</p>", blocks: [para("a"), para("b")] },
  {
    name: "a list item opening with a fence makes no empty bullet",
    md: "<ul>\n<li>\n```\ncode\n```\n</li>\n</ul>",
    blocks: [empty, para("code"), empty],
  },
  {
    name: "HTML list wrappers",
    md: '<ol type="a">\n<li>\nfirst\n</li>\n</ol>\n<ul>\n<li>\nsecond\n</li>\n</ul>\nafter',
    blocks: [
      { type: "numberedListItem", content: [{ type: "text", text: "first" }] },
      { type: "bulletListItem", content: [{ type: "text", text: "second" }] },
      para("after"),
    ],
  },
  {
    name: "tags in inline code and fenced code stay as written",
    md: "`<p />`\n```\n<p />\n<li>\n```",
    blocks: [
      { type: "paragraph", content: [{ type: "text", text: "<p />", code: true }] },
      empty, // the fence line itself: the converter has no code blocks
      para("<p />"),
      para("<li>"),
      empty,
    ],
  },
  {
    name: "heading level 2",
    md: "## Title",
    blocks: [{ type: "heading", level: 2, content: [{ type: "text", text: "Title" }] }],
  },
  {
    name: "checked check item",
    md: "- [x] done",
    blocks: [{ type: "checkListItem", checked: true, content: [{ type: "text", text: "done" }] }],
  },
  {
    name: "unchecked check item",
    md: "* [ ] todo",
    blocks: [{ type: "checkListItem", checked: false, content: [{ type: "text", text: "todo" }] }],
  },
  {
    name: "numbered item",
    md: "3. third",
    blocks: [{ type: "numberedListItem", content: [{ type: "text", text: "third" }] }],
  },
  {
    name: "bullet item",
    md: "• point",
    blocks: [{ type: "bulletListItem", content: [{ type: "text", text: "point" }] }],
  },
  { name: "divider", md: "---", blocks: [{ type: "divider" }] },
  {
    name: "exported callout",
    md: "<aside>\n💡 Note\n- inside\n</aside>",
    blocks: [
      {
        type: "callout",
        icon: "💡",
        content: [{ type: "text", text: "Note" }],
        children: [{ type: "bulletListItem", content: [{ type: "text", text: "inside" }] }],
      },
    ],
  },
  {
    name: "exported callout with an image icon",
    md: '<aside>\n<img src="https://www.notion.so/icons/star_gray.svg" alt="star" width="40px" />\n\nNote\n- inside\n</aside>',
    blocks: [
      {
        type: "callout",
        icon: "💡",
        content: [{ type: "text", text: "Note" }],
        children: [{ type: "bulletListItem", content: [{ type: "text", text: "inside" }] }],
      },
    ],
  },
  {
    name: "bold tag",
    md: "<b>Hi</b> there",
    blocks: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Hi", bold: true },
          { type: "text", text: " there" },
        ],
      },
    ],
  },
  {
    name: "link",
    md: "[site](https://example.com)",
    blocks: [
      {
        type: "paragraph",
        content: [{ type: "link", href: "https://example.com", content: [{ type: "text", text: "site" }] }],
      },
    ],
  },
  {
    name: "br becomes a newline inside one block",
    md: "a<br />b",
    blocks: [{ type: "paragraph", content: [{ type: "text", text: "a\nb" }] }],
  },
  {
    name: "notion-hosted image",
    md: `![Diagram](${NOTION_URL})`,
    blocks: [
      {
        type: "image",
        image: {
          kind: "notion-hosted",
          url: NOTION_URL,
          notionBlockId: `md:${sha1("https://prod-files-secure.s3.us-west-2.amazonaws.com/abc/diagram.png")}`,
          caption: "Diagram",
        },
      },
    ],
  },
  {
    name: "external image",
    md: "![Pic](https://example.com/pic.png)",
    blocks: [
      {
        type: "image",
        image: {
          kind: "external",
          url: "https://example.com/pic.png",
          notionBlockId: `md:${sha1("https://example.com/pic.png")}`,
          caption: "Pic",
        },
      },
    ],
  },
  {
    name: "image without alt has no caption",
    md: "![](https://example.com/x.png)",
    blocks: [
      {
        type: "image",
        image: {
          kind: "external",
          url: "https://example.com/x.png",
          notionBlockId: `md:${sha1("https://example.com/x.png")}`,
        },
      },
    ],
  },
  {
    name: "comment anchor span unwrapped to its inner text",
    md: 'a <span discussion-urls="discussion://p/b/c">**marked** text</span> z',
    blocks: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "a " },
          { type: "text", text: "marked", bold: true },
          { type: "text", text: " text z" },
        ],
      },
    ],
  },
  {
    name: "comment anchor around another span, which is kept",
    md: '<span discussion-urls="discussion://p"><span underline="true">u</span></span>',
    blocks: [{ type: "paragraph", content: [{ type: "text", text: '<span underline="true">u</span>' }] }],
  },
  {
    name: "image of a Notion file block becomes a placeholder",
    md: '<image source="notion-file-block://41a0/24fb?space_id=db20&name=PXL.jpg" />',
    blocks: [{ type: "paragraph", content: [{ type: "text", text: "Image not imported, re-run with --source api" }] }],
  },
  {
    name: "captioned file-block image keeps its caption in the placeholder",
    md: "![Chart](notion-file-block://41a0/24fb)",
    blocks: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Image not imported, re-run with --source api: " },
          { type: "text", text: "Chart" },
        ],
      },
    ],
  },
  {
    name: "file-block caption markup is parsed",
    md: "![**Chart**](notion-file-block://41a0/24fb)",
    blocks: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Image not imported, re-run with --source api: " },
          { type: "text", text: "Chart", bold: true },
        ],
      },
    ],
  },
  ...["![](notion-file-block://a/b)", '<image source="notion-file-block://a/b" />'].map((image) => ({
    name: `callout icon line followed by ${image.startsWith("!") ? "a markdown" : "a tag"} file-block image`,
    md: `<aside>\n<img src="https://www.notion.so/icons/star_gray.svg" />\n${image}\nbody\n</aside>`,
    blocks: [
      {
        type: "callout" as const,
        icon: "💡",
        content: [],
        children: [
          { type: "paragraph" as const, content: [{ type: "text" as const, text: "Image not imported, re-run with --source api" }] },
          { type: "paragraph" as const, content: [{ type: "text" as const, text: "body" }] },
        ],
      },
    ],
  })),
  {
    name: "image tag with a web url is an image",
    md: '<image source="https://example.com/t.png">Tag</image>',
    blocks: [
      {
        type: "image",
        image: { kind: "external", url: "https://example.com/t.png", notionBlockId: `md:${sha1("https://example.com/t.png")}`, caption: "Tag" },
      },
    ],
  },
  {
    name: "image line with an unparseable url stays a paragraph",
    md: "![x](not a url)",
    blocks: [{ type: "paragraph", content: [{ type: "text", text: "![x](not a url)" }] }],
  },
];

describe("notionMarkdownToBlocks", () => {
  it.each(cases)("converts $name", ({ md, blocks }) => {
    expect(notionMarkdownToBlocks(md)).toEqual(blocks);
  });

  it.each([
    { md: "- [ ]", checked: false },
    { md: "- [x]", checked: true },
    { md: "* [ ]  ", checked: false },
  ])("keeps an empty to-do ($md) as an empty check item", ({ md, checked }) => {
    expect(notionMarkdownToBlocks(md)).toEqual([{ type: "checkListItem", checked, content: [] }]);
  });

  it("gives the same notionBlockId for URLs that differ only in the query", () => {
    const [a] = notionMarkdownToBlocks("![a](https://example.com/p.png?v=1)");
    const [b] = notionMarkdownToBlocks("![a](https://example.com/p.png?v=2)");
    expect(a?.image?.notionBlockId).toBe(b?.image?.notionBlockId);
  });

  it("keeps one block per non-empty line and skips blank lines", () => {
    expect(notionMarkdownToBlocks("one\r\n\n\ntwo\n")).toHaveLength(2);
  });
});
