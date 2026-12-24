import { FileId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../../../test/harness/mcp.ts";
import { newId } from "../../../../ids.ts";
import { toServerBlock } from "../write/server-block.ts";
import { blocksToMarkdown, markdownToBlocks } from "./convert.ts";
import { fileToken, resolveNotionTokens } from "./notion-tokens.ts";

afterAll(async () => {
  await closeTestDb();
});

const fileUrl = (): string => `/api/v1/files/${FileId.parse(newId())}`;

describe("media: image captions and file blocks", () => {
  it("keeps the Markdown alt as the image caption and exports it back", async () => {
    const url = fileUrl();
    const blocks = await markdownToBlocks(`![A caption](${url})`);
    expect(blocks[0]).toMatchObject({ type: "image", props: { url, caption: "A caption" } });

    const exported = await blocksToMarkdown(blocks.map(toServerBlock));
    expect(exported).toContain(url);
    expect(exported).toContain("A caption");
    const reimported = await markdownToBlocks(exported);
    expect(reimported[0]).toMatchObject({ type: "image", props: { url, caption: "A caption" } });
  });

  it("gives an empty caption for an empty alt", async () => {
    const blocks = await markdownToBlocks(`![](${fileUrl()})`);
    expect(blocks[0]).toMatchObject({ type: "image", props: { caption: "" } });
  });

  it("turns an own-file tag into a file block and exports it back as the same tag", async () => {
    const url = fileUrl();
    const tag = `<file source="${url}">report.pdf</file>`;
    const blocks = await markdownToBlocks(tag);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: "file", props: { url, name: "report.pdf" } });

    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { id } = await t.env.services.createPage(ctx, { parent: { type: "team", teamId: t.teamId }, title: "Media" });
      await t.env.services.writeMarkdown(ctx, id, tag, { mode: "replace" });

      const markdown = await t.env.services.pageMarkdown(ctx, id);
      expect(markdown.trim()).toBe(tag);
      const roundTrip = await markdownToBlocks(markdown);
      expect(roundTrip[0]).toMatchObject({ type: "file", props: { url, name: "report.pdf" } });
    } finally {
      await t.close();
    }
  });

  it("exports body text that looks like a file placeholder unchanged next to a file block", async () => {
    const url = fileUrl();
    const tag = `<file source="${url}">report.pdf</file>`;
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { id } = await t.env.services.createPage(ctx, { parent: { type: "team", teamId: t.teamId }, title: "Media" });
      await t.env.services.writeMarkdown(ctx, id, `tntag0tn and tntag0x0tn stay\n\n${tag}`, { mode: "replace" });

      const markdown = await t.env.services.pageMarkdown(ctx, id);
      expect(markdown).toContain("tntag0tn and tntag0x0tn stay");
      expect(markdown.split(tag)).toHaveLength(2);
    } finally {
      await t.close();
    }
  });

  it("falls back to the name file when the tag has no text", async () => {
    const url = fileUrl();
    const blocks = await markdownToBlocks(`<pdf source="${url}"></pdf>`);
    expect(blocks[0]).toMatchObject({ type: "file", props: { url, name: "file" } });
  });

  it("turns a file tag in a bullet list or mid-sentence into a link without leaving sentinels", async () => {
    const url = fileUrl();
    const resolved = resolveNotionTokens([
      { type: "bulletListItem", content: [{ type: "text", text: fileToken("spec.pdf", url) }], children: [] },
      { type: "paragraph", content: [{ type: "text", text: `See ${fileToken("notes.pdf", url)} here.` }], children: [] },
    ]);
    expect(JSON.stringify(resolved)).not.toContain("\uE002");
    expect(resolved[0]).toMatchObject({
      type: "bulletListItem",
      content: [{ type: "link", href: url, content: [{ type: "text", text: "spec.pdf" }] }],
    });
    expect(resolved[1]).toMatchObject({
      type: "paragraph",
      content: [
        { type: "text", text: "See " },
        { type: "link", href: url, content: [{ type: "text", text: "notes.pdf" }] },
        { type: "text", text: " here." },
      ],
    });

    const md = `- <file source="${url}">spec.pdf</file>\n\nSee <file source="${url}">notes.pdf</file> here.`;
    const blocks = await markdownToBlocks(md);
    expect(JSON.stringify(blocks)).not.toContain("\uE002");
    expect(blocks[0]).toMatchObject({ type: "bulletListItem", content: [{ type: "text", text: "spec.pdf" }] });
    expect(blocks[1]).toMatchObject({
      type: "paragraph",
      content: [
        { type: "text", text: "See " },
        { type: "text", text: "notes.pdf" },
        { type: "text", text: " here." },
      ],
    });
  });
});
