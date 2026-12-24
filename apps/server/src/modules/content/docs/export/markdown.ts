import type { PageId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { scopedRead } from "../../../../db/scoped.ts";
import type { PageService } from "../../pages/service.ts";
import { pageMentionTag } from "../markdown/notion-tokens.ts";
import { readBodyBlocks, taggedMarkdown, type MarkdownTags } from "./tags.ts";

export type PageMarkdownDeps = {
  db: { orm: NodePgDatabase };
  /** The page service `get` op: its `can(page.read)` and membership checks run before any body read. */
  pages: Pick<PageService, "get">;
};

/** Quotes, angle brackets and whitespace would end the attribute or the tag: they are percent-encoded. */
const attr = (value: string): string => value.replace(/["<>\s]/g, encodeURIComponent);

// Notion's `<file source="…">name</file>` and `<mention-date start="…"/>`, and `<mention-page id="…"/>`. The MCP path
// reads each back as the same content (ADR 0014), so an agent that rewrites a page keeps them.
//
// Person mentions stay as text on purpose: a rewritten page gets new block ids, and body mentions notify once per
// block, so reading them back as mentions would notify everyone again on each rewrite.
const AGENT_TAGS: MarkdownTags = {
  file: (url, name) => `<file source="${attr(url)}">${name.replace(/[<>]/g, "_")}</file>`,
  page: (pageId) => pageMentionTag(attr(pageId)),
  date: (isoDay) => `<mention-date start="${attr(isoDay)}"/>`,
};

/**
 * Markdown of a page body for agents: stored Y.Doc state → blocks → Markdown. File blocks are written as `<file>` tags
 * with their stored `/api/v1/files/<id>` links, page links and dates as `<mention-…>` tags. The export never mints a
 * signed blob URL. A page with no `page_docs` row exports as the empty string.
 */
export function createPageMarkdown(deps: PageMarkdownDeps) {
  return async function pageMarkdown(ctx: ServiceCtx, pageId: PageId): Promise<string> {
    await deps.pages.get(ctx, { pageId });
    const blocks = await readBodyBlocks(scopedRead(deps.db.orm, ctx.workspaceId), pageId);
    return blocks.length === 0 ? "" : taggedMarkdown(blocks, AGENT_TAGS);
  };
}
