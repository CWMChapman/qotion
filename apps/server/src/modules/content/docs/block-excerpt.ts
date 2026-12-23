import { and, eq, inArray } from "drizzle-orm";
import { DocBlock, PageId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { filterMemberIds } from "../../workspaces/index.ts";
import { blockText, type MentionName } from "./derive/block-text.ts";
import { blocks } from "./tables.ts";

export interface BlockRef {
  pageId: PageId;
  blockId: string;
}

export const blockExcerptKey = (ref: BlockRef): string => `${ref.pageId}\0${ref.blockId}`;

/**
 * Plain text of single blocks (children excluded), read from the derived `blocks` rows and keyed by
 * `blockExcerptKey`. Missing, unparsable and textless blocks are absent. The caller checks page access.
 */
export async function getBlockExcerpts(
  db: Pick<Db, "orm">,
  opts: { workspaceId: WorkspaceId; refs: readonly BlockRef[] },
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (opts.refs.length === 0) return out;
  const wanted = new Set(opts.refs.map(blockExcerptKey));
  const rows = await db.orm
    .select({
      pageId: blocks.pageId,
      id: blocks.id,
      type: blocks.type,
      props: blocks.props,
      content: blocks.content,
    })
    .from(blocks)
    .where(
      and(
        eq(blocks.workspaceId, opts.workspaceId),
        inArray(blocks.pageId, [...new Set(opts.refs.map((r) => r.pageId))]),
        inArray(blocks.id, [...new Set(opts.refs.map((r) => r.blockId))]),
      ),
    );
  const parsed = rows.flatMap((row) => {
    const key = blockExcerptKey({ pageId: PageId.parse(row.pageId), blockId: row.id });
    if (!wanted.has(key)) return [];
    const { id, type, props, content } = row;
    const block = DocBlock.safeParse({ id, type, props, content, children: [] });
    return block.success ? [{ key, block: block.data }] : [];
  });

  const mentioned = new Set<UserId>();
  for (const { block } of parsed) {
    blockText(block, (id) => {
      mentioned.add(id);
      return "";
    });
  }
  const users = await getUsersByIds(db, await filterMemberIds(db, opts.workspaceId, [...mentioned]));
  const names = new Map(users.map((u) => [u.id, u.name]));
  const mention: MentionName = (id) => names.get(id) || "someone";

  for (const { key, block } of parsed) {
    const text = blockText(block, mention).trim();
    if (text !== "") out.set(key, text);
  }
  return out;
}
