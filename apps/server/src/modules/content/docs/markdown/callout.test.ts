import { describe, expect, it } from "vitest";
import { blocksToYDoc, yDocToBlocks } from "../blocks/convert.ts";
import { blocksToMarkdown, markdownToBlocks } from "./convert.ts";

const shape = (blocks: Awaited<ReturnType<typeof markdownToBlocks>>) => blocks.map((b) => [b.type, b.type === "callout" ? b.props?.icon : undefined]);

describe("callout Markdown", () => {
  it("writes `> icon text` and keeps the block through the Yjs doc", async () => {
    const doc = blocksToYDoc([{ id: "c", type: "callout", props: { icon: "🔥", backgroundColor: "red" }, content: "Hot" }]);
    const blocks = yDocToBlocks(doc);
    expect(blocks[0]).toMatchObject({ type: "callout", props: { icon: "🔥", backgroundColor: "red" } });
    expect(await blocksToMarkdown(blocks)).toBe("> 🔥 Hot\n");
  });

  it("reads <aside> as a callout, with its icon and nested blocks", async () => {
    const blocks = await markdownToBlocks("<aside>\n🔥 Two\n\n- a\n</aside>\n\nafter");
    expect(shape(blocks)).toEqual([
      ["callout", "🔥"],
      ["paragraph", undefined],
    ]);
    expect(blocks[0]).toMatchObject({ content: [{ text: "Two" }], children: [{ type: "bulletListItem" }] });
  });

  it("keeps the lines after an unclosed <aside> as ordinary blocks", async () => {
    const blocks = await markdownToBlocks("before\n\n<aside>\n🔥 Stray\n\n<aside>\n\n# Title\n\n- a");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "paragraph", "heading", "bulletListItem"]);
    expect(JSON.stringify(blocks)).not.toContain("aside");
  });

  it("leaves a plain quote and an <aside> inside a code fence alone", async () => {
    expect(shape(await markdownToBlocks("> said"))).toEqual([["quote", undefined]]);
    const [code] = await markdownToBlocks("```\n<aside>\n```");
    expect(code).toMatchObject({ type: "codeBlock" });
    expect(JSON.stringify(code)).toContain("<aside>");
  });
});
