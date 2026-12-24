import { PageId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../../../test/harness/mcp.ts";
import { newId } from "../../../../ids.ts";
import { markdownToBlocks } from "./convert.ts";

afterAll(async () => {
  await closeTestDb();
});

const pageTag = (id: string): string => `<mention-page id="${id}"/>`;

/** Writes `markdown` as a page body and reads it back the way an agent does (`fetch`). */
async function writeThenRead(markdown: string): Promise<string> {
  const t = await createMcpTestEnv();
  try {
    const ctx = await t.env.ctxFor(t.workspace.id);
    const { id } = await t.env.services.createPage(ctx, { parent: { type: "team", teamId: t.teamId }, title: "Links" });
    await t.env.services.writeMarkdown(ctx, id, markdown, { mode: "replace" });
    return (await t.env.services.pageMarkdown(ctx, id)).trim();
  } finally {
    await t.close();
  }
}

describe("page links and dates survive an agent's read and write back", () => {
  it("turns a page tag with an id into a page link", async () => {
    const pageId = PageId.parse(newId());
    const [block] = await markdownToBlocks(`See ${pageTag(pageId)} first`);
    expect(block).toMatchObject({
      type: "paragraph",
      content: [{ type: "text", text: "See " }, { type: "pageMention", props: { pageId } }, { type: "text", text: " first" }],
    });
  });

  it("reads back the same tags in paragraphs, nested lists, callouts and tables", async () => {
    const link = pageTag(PageId.parse(newId()));
    const date = '<mention-date start="2026-12-24"/>';
    for (const markdown of [`See ${link} on ${date} please`, `${link}${link}`, `* Parent\n  * Child ${link}`, `> 🔥 Read ${link}`]) {
      const read = await writeThenRead(markdown);
      expect(read.split(link).length).toBe(markdown.split(link).length);
      expect(read.split(date).length).toBe(markdown.split(date).length);
      expect(read).not.toMatch(/@page|tntag/);
    }
    const table = await writeThenRead(`| Page | Due |\n| --- | --- |\n| ${link} | ${date} |`);
    expect(table).toContain(link);
    expect(table).toContain(date);
  });

  it("keeps a tag in inline code or a code block as literal text", async () => {
    const link = pageTag(PageId.parse(newId()));
    const [inline] = await markdownToBlocks(`Write \`${link}\` here`);
    expect(inline).toMatchObject({ content: [{ text: "Write " }, { text: link, styles: { code: true } }, { text: " here" }] });
    const [fence] = await markdownToBlocks(`\`\`\`\n${link}\n\`\`\``);
    expect(fence).toMatchObject({ type: "codeBlock", content: [{ text: link }] });
  });

  it("does not turn a user tag into a mention, which would notify that person on every rewrite", async () => {
    const [block] = await markdownToBlocks(`Ask <mention-user id="${newId()}">Ann</mention-user>`);
    expect(block).toMatchObject({ content: [{ type: "text", text: "Ask Ann" }] });
  });

  it("ignores an id that is not a page id and keeps the label", async () => {
    const [block] = await markdownToBlocks('See <mention-page id="nope">Roadmap</mention-page>');
    expect(block).toMatchObject({ content: [{ type: "text", text: "See Roadmap" }] });
  });
});
