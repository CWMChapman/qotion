import type { DocBlock } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { markdownToBlocks } from "./convert.ts";

/** Blocks as `type: text` lines, children indented, so a test reads like the page. */
function outline(blocks: readonly DocBlock[], depth = 0): string[] {
  return blocks.flatMap((b) => {
    const content = "content" in b && Array.isArray(b.content) ? b.content : [];
    const text = content
      .map((c) => {
        if (c.type === "text") return c.text;
        if (c.type === "link") return `[${c.content.map((t) => t.text).join("")}](${c.href})`;
        if (c.type === "dateMention") return `@${c.props.date}`;
        return `<${c.type}>`;
      })
      .join("");
    return [`${"  ".repeat(depth)}${b.type}: ${text}`, ...outline(b.children, depth + 1)];
  });
}

const parse = async (md: string) => outline(await markdownToBlocks(md));

describe("Notion-flavoured Markdown: callouts", () => {
  it("reads <callout icon> with its color and children", async () => {
    const blocks = await markdownToBlocks('<callout icon="💡" color="yellow_bg">\n\tHeads up\n\t- one\n\t- two\n</callout>\n\nafter');
    expect(outline(blocks)).toEqual(["callout: Heads up", "  bulletListItem: one", "  bulletListItem: two", "paragraph: after"]);
    expect(blocks[0]).toMatchObject({ type: "callout", props: { icon: "💡", backgroundColor: "yellow" } });
  });

  it("reads a one-line callout and one whose text is on the tag's line", async () => {
    expect(await parse('<callout icon="🔥">Hot</callout>')).toEqual(["callout: Hot"]);
    const [block] = await markdownToBlocks('<callout icon="🔥">Hot\n\nmore\n</callout>');
    expect(outline(block ? [block] : [])).toEqual(["callout: Hot", "  paragraph: more"]);
    expect(block).toMatchObject({ props: { icon: "🔥" } });
  });

  it("keeps the default icon when the icon is a Notion icon rather than an emoji", async () => {
    const [block] = await markdownToBlocks('<callout icon="/icons/bell_gray.svg">Note</callout>');
    expect(block).toMatchObject({ type: "callout", props: {} });
    expect(block?.type === "callout" ? block.props?.icon : "x").toBeUndefined();
  });
});

describe("Notion-flavoured Markdown: toggles", () => {
  it("reads <details><summary> as a toggle list item with children", async () => {
    expect(await parse("<details>\n<summary>More</summary>\n\nHidden **text**\n</details>")).toEqual([
      "toggleListItem: More",
      "  paragraph: Hidden text",
    ]);
  });

  it("reads <toggle> and a toggle heading, whose text is bold", async () => {
    expect(await parse("<toggle>\nTitle\n\nchild\n</toggle>")).toEqual(["toggleListItem: Title", "  paragraph: child"]);
    const [heading] = await markdownToBlocks('<toggle heading="h2">\n\tSection\n\n\tbody\n</toggle>');
    expect(outline(heading ? [heading] : [])).toEqual(["toggleListItem: Section", "  paragraph: body"]);
    expect(heading).toMatchObject({ content: [{ type: "text", text: "Section", styles: { bold: true } }] });
  });

  it("reads ▶ toggles and {toggle} headings over indented children", async () => {
    expect(await parse("▶ Open me\n\tinside\n\t▶ Nested\n\t\tdeep\nafter")).toEqual([
      "toggleListItem: Open me",
      "  paragraph: inside",
      "  toggleListItem: Nested",
      "    paragraph: deep",
      "paragraph: after",
    ]);
    expect(await parse('## Plan {toggle="true"}\n\tstep')).toEqual(["toggleListItem: Plan", "  paragraph: step"]);
  });
});

describe("Notion-flavoured Markdown: inline tags", () => {
  it("keeps page and user mention labels as text", async () => {
    expect(await parse('See <mention-page url="https://www.notion.so/abc">Roadmap</mention-page> with <mention-user url="user://1">Ann</mention-user>')).toEqual([
      "paragraph: See Roadmap with Ann",
    ]);
    expect(await parse('Ask <mention url="user://1">Bo</mention> or <mention url="user://2"/>')).toEqual(["paragraph: Ask Bo or @user"]);
  });

  it("turns <date> and <mention-date> into date mentions, keeping ranges, times and bad dates as text", async () => {
    expect(await parse('Due <mention-date start="2026-03-04"/> then <date start="2026-05-01" end="2026-05-03" />')).toEqual([
      "paragraph: Due @2026-03-04 then @2026-05-01 → @2026-05-03",
    ]);
    expect(await parse('At <date start="2026-03-04" start-time="09:30" /> or <date start="2026-02-30" />')).toEqual([
      "paragraph: At @2026-03-04 09:30 or 2026-02-30",
    ]);
  });

  it("drops span colours and keeps the text", async () => {
    expect(await parse('A <span color="red">red</span> word')).toEqual(["paragraph: A red word"]);
  });

  it("links external media and marks Notion-hosted ones as not imported", async () => {
    expect(await parse('<image source="https://example.com/a.png">Chart</image>')).toEqual(["paragraph: [Chart](https://example.com/a.png)"]);
    expect(await parse('<pdf source="https://example.com/a.pdf"></pdf>')).toEqual(["paragraph: [https://example.com/a.pdf](https://example.com/a.pdf)"]);
    expect(await parse('<image source="notion-file-block://abc">Photo</image>')).toEqual(["paragraph: Photo (image not imported)"]);
    const [file] = await markdownToBlocks('<file source="attachment:1:x.zip" />');
    expect(file).toMatchObject({ content: [{ text: "(file not imported)", styles: { italic: true } }] });
  });

  it("makes an <image> of a file stored here an image block of its own", async () => {
    const src = "/api/v1/files/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    const blocks = await markdownToBlocks(`Before\n<image source="${src}">Chart</image>\nAfter`);
    expect(outline(blocks)).toEqual(["paragraph: Before", "image: ", "paragraph: After"]);
    expect(blocks[1]).toMatchObject({ type: "image", props: { url: src } });
    expect(await parse('<image source="/api/v1/files/not-an-id">X</image>')).toEqual(["paragraph: X (image not imported)"]);
  });

  it("links child pages and databases by their URL", async () => {
    expect(await parse('<page url="https://www.notion.so/p1">Specs</page>\n\n<database url="https://www.notion.so/d1" inline="false">Tasks</database>')).toEqual([
      "paragraph: [Specs](https://www.notion.so/p1)",
      "paragraph: [Tasks](https://www.notion.so/d1)",
    ]);
    expect(await parse('<page url="{{page-1}}">Draft</page>')).toEqual(["paragraph: Draft"]);
  });
});

describe("Notion-flavoured Markdown: layout", () => {
  it("flattens columns into their blocks, in order", async () => {
    expect(await parse('<columns>\n\t<column ratio="50">\n\t\tLeft\n\t</column>\n\t<column>\n\t\t- right\n\t</column>\n</columns>')).toEqual([
      "paragraph: Left",
      "bulletListItem: right",
    ]);
  });

  it("keeps empty paragraphs", async () => {
    expect(await parse("one\n<empty-block/>\ntwo\n\n<p />\n\n<p></p>\n\nthree")).toEqual([
      "paragraph: one",
      "paragraph: ",
      "paragraph: two",
      "paragraph: ",
      "paragraph: ",
      "paragraph: three",
    ]);
  });

  it("leaves tags inside code fences alone", async () => {
    const [code] = await markdownToBlocks('```\n<callout icon="💡">x</callout>\n<date start="2026-01-01"/>\n```');
    expect(code).toMatchObject({ type: "codeBlock" });
    expect(JSON.stringify(code)).toContain('<callout icon=\\"💡\\">x</callout>');
    expect(JSON.stringify(code)).toContain("<date start");
  });
});

describe("Notion-flavoured Markdown: a fetched page", () => {
  it("keeps the structure and text of a mixed page", async () => {
    const md = [
      "# Launch plan",
      'Owner: <mention-user url="user://u1">Ann</mention-user>, due <mention-date start="2026-04-01"/>',
      '<callout icon="⚠️" color="red_bg">',
      "\tFreeze on **Friday**",
      "</callout>",
      "<columns>",
      "\t<column>",
      "\t\t## Goals",
      "\t\t- Ship",
      "\t</column>",
      "\t<column>",
      '\t\t<toggle heading="h3">',
      "\t\t\tRisks",
      "",
      "\t\t\t1. Load",
      "\t\t</toggle>",
      "\t</column>",
      "</columns>",
      "<empty-block/>",
      '<page url="https://www.notion.so/notes">Notes</page>',
      '<image source="notion-file-block://img">Diagram</image>',
    ].join("\n");
    expect(await parse(md)).toEqual([
      "heading: Launch plan",
      "paragraph: Owner: Ann, due @2026-04-01",
      "callout: Freeze on Friday",
      "heading: Goals",
      "bulletListItem: Ship",
      "toggleListItem: Risks",
      "  numberedListItem: Load",
      "paragraph: ",
      "paragraph: [Notes](https://www.notion.so/notes)",
      "paragraph: Diagram (image not imported)",
    ]);
  });
});
