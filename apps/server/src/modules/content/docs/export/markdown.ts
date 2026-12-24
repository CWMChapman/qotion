import type { PageId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as Y from "yjs";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { scopedRead } from "../../../../db/scoped.ts";
import type { PageService } from "../../pages/service.ts";
import { yDocToBlocks, type ServerBlock, type ServerInlineContent, type ServerPartialBlock } from "../blocks/convert.ts";
import { blocksToMarkdown } from "../markdown/convert.ts";
import { pageMentionTag } from "../markdown/notion-tokens.ts";
import { readDoc } from "../store/repo.ts";

export type PageMarkdownDeps = {
  db: { orm: NodePgDatabase };
  /** The page service `get` op: its `can(page.read)` and membership checks run before any body read. */
  pages: Pick<PageService, "get">;
};

// BlockNote's Markdown exporter has no file block, and writes a page link as the bare label `@page`. Each file block,
// page link and date becomes a plain placeholder text, and the placeholder is swapped for its tag once the Markdown is
// built, so the tag is never escaped: Notion's `<file source="…">name</file>` and `<mention-date start="…"/>`, and
// `<mention-page id="…"/>`. The MCP path reads each back as the same content (ADR 0014), so an agent that rewrites a
// page keeps them. The placeholder's stem is chosen so it occurs nowhere in the page's own text, so body text that
// looks like a placeholder is never replaced.
//
// Person mentions stay as text on purpose: a rewritten page gets new block ids, and body mentions notify once per
// block, so reading them back as mentions would notify everyone again on each rewrite.

function placeholderStem(blocks: readonly ServerPartialBlock[]): string {
  const text = JSON.stringify(blocks);
  let n = 0;
  while (text.includes(`tntag${n}x`)) n += 1;
  return `tntag${n}x`;
}

/** Quotes, angle brackets and whitespace would end the attribute or the tag: they are percent-encoded. */
const attrUrl = (url: string): string => url.replace(/["<>\s]/g, encodeURIComponent);

function fileTagFor(block: ServerPartialBlock): string {
  const props: Record<string, unknown> = block.props ?? {};
  const url = typeof props["url"] === "string" ? props["url"] : "";
  const name = typeof props["name"] === "string" ? props["name"] : "";
  return `<file source="${attrUrl(url)}">${name.replace(/[<>]/g, "_")}</file>`;
}

type Tags = { stem: string; tags: string[] };
type Inline = ServerInlineContent[number];
type TextRun = Extract<Inline, { type: "text" }>;

function placeholder(tag: string, out: Tags): TextRun {
  const index = out.tags.push(tag) - 1;
  return { type: "text", text: `${out.stem}${index}tn`, styles: {} };
}

function replaceInline(items: ServerInlineContent, out: Tags): ServerInlineContent {
  return items.map((item) => {
    if (item.type === "pageMention" && "pageId" in item.props) return placeholder(pageMentionTag(attrUrl(item.props.pageId)), out);
    if (item.type === "dateMention" && "date" in item.props) return placeholder(`<mention-date start="${attrUrl(item.props.date)}"/>`, out);
    return item;
  });
}

function replaceContent(block: ServerBlock, out: Tags): ServerPartialBlock {
  if (block.type === "codeBlock" || block.content === undefined) return block;
  if (block.type === "table") {
    const rows = block.content.rows.map((row) => ({
      cells: row.cells.map((cell) =>
        Array.isArray(cell)
          ? { type: "tableCell" as const, content: replaceInline(cell, out) }
          : { ...cell, content: replaceInline(cell.content, out) },
      ),
    }));
    return { ...block, content: { ...block.content, rows } };
  }
  return { ...block, content: replaceInline(block.content, out) };
}

function replaceTagged(blocks: readonly ServerBlock[], out: Tags): ServerPartialBlock[] {
  return blocks.map((block) => {
    const children = replaceTagged(block.children, out);
    if (block.type !== "file") return { ...replaceContent(block, out), children };
    return { id: block.id, type: "paragraph", props: {}, content: [placeholder(fileTagFor(block), out)], children };
  });
}

function restoreTags(markdown: string, out: Tags): string {
  if (out.tags.length === 0) return markdown;
  const pattern = new RegExp(`${out.stem}(\\d+)tn`, "g");
  return markdown.replace(pattern, (whole: string, index: string) => out.tags[Number(index)] ?? whole);
}

/**
 * Markdown of a page body: stored Y.Doc state → blocks → Markdown. File blocks are written as `<file>` tags with
 * their stored `/api/v1/files/<id>` links, page links and dates as `<mention-…>` tags. The export never mints a
 * signed blob URL. A page with no `page_docs` row exports as the empty string.
 */
export function createPageMarkdown(deps: PageMarkdownDeps) {
  return async function pageMarkdown(ctx: ServiceCtx, pageId: PageId): Promise<string> {
    await deps.pages.get(ctx, { pageId });
    const row = await readDoc(scopedRead(deps.db.orm, ctx.workspaceId), pageId);
    if (row === null) return "";
    const doc = new Y.Doc();
    Y.applyUpdate(doc, row.ydoc);
    const stored = yDocToBlocks(doc);
    const out: Tags = { stem: placeholderStem(stored), tags: [] };
    const blocks = replaceTagged(stored, out);
    return restoreTags(await blocksToMarkdown(blocks), out);
  };
}
