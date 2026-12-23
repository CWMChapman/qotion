import type { PageId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as Y from "yjs";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { scopedRead } from "../../../../db/scoped.ts";
import type { PageService } from "../../pages/service.ts";
import { yDocToBlocks, type ServerPartialBlock } from "../blocks/convert.ts";
import { blocksToMarkdown } from "../markdown/convert.ts";
import { readDoc } from "../store/repo.ts";

export type PageMarkdownDeps = {
  db: { orm: NodePgDatabase };
  /** The page service `get` op: its `can(page.read)` and membership checks run before any body read. */
  pages: Pick<PageService, "get">;
};

// BlockNote's Markdown exporter has no file block: a file block becomes a plain placeholder paragraph, and the
// placeholder is swapped for Notion's `<file source="…">name</file>` tag once the Markdown is built, so the tag is
// never escaped. The MCP path reads it back as the same file block (ADR 0014). The placeholder's stem is chosen so
// it occurs nowhere in the page's own text, so body text that looks like a placeholder is never replaced.

function placeholderStem(blocks: readonly ServerPartialBlock[]): string {
  const text = JSON.stringify(blocks);
  let n = 0;
  while (text.includes(`tnfile${n}x`)) n += 1;
  return `tnfile${n}x`;
}

/** Quotes, angle brackets and whitespace would end the attribute or the tag: they are percent-encoded. */
const attrUrl = (url: string): string => url.replace(/["<>\s]/g, encodeURIComponent);

function fileTagFor(block: ServerPartialBlock): string {
  const props: Record<string, unknown> = block.props ?? {};
  const url = typeof props["url"] === "string" ? props["url"] : "";
  const name = typeof props["name"] === "string" ? props["name"] : "";
  return `<file source="${attrUrl(url)}">${name.replace(/[<>]/g, "_")}</file>`;
}

type FileTags = { stem: string; tags: string[] };

function replaceFileBlocks(blocks: readonly ServerPartialBlock[], out: FileTags): ServerPartialBlock[] {
  return blocks.map((block) => {
    if (block.type === "file") {
      const index = out.tags.push(fileTagFor(block)) - 1;
      return {
        id: block.id,
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: `${out.stem}${index}tn`, styles: {} }],
        children: block.children ?? [],
      };
    }
    if (block.children === undefined || block.children.length === 0) return block;
    return { ...block, children: replaceFileBlocks(block.children, out) };
  });
}

function restoreFileTags(markdown: string, out: FileTags): string {
  if (out.tags.length === 0) return markdown;
  const placeholder = new RegExp(`${out.stem}(\\d+)tn`, "g");
  return markdown.replace(placeholder, (whole: string, index: string) => out.tags[Number(index)] ?? whole);
}

/**
 * Markdown of a page body: stored Y.Doc state → blocks → Markdown. File blocks are written as `<file>` tags with
 * their stored `/api/v1/files/<id>` links; the export never mints a signed blob URL. A page with no `page_docs` row
 * exports as the empty string.
 */
export function createPageMarkdown(deps: PageMarkdownDeps) {
  return async function pageMarkdown(ctx: ServiceCtx, pageId: PageId): Promise<string> {
    await deps.pages.get(ctx, { pageId });
    const row = await readDoc(scopedRead(deps.db.orm, ctx.workspaceId), pageId);
    if (row === null) return "";
    const doc = new Y.Doc();
    Y.applyUpdate(doc, row.ydoc);
    const stored = yDocToBlocks(doc);
    const out: FileTags = { stem: placeholderStem(stored), tags: [] };
    const blocks = replaceFileBlocks(stored, out);
    return restoreFileTags(await blocksToMarkdown(blocks), out);
  };
}
