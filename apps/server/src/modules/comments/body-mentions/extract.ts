import type { DocBlock, InlineContent, UserId } from "@tn/core/contracts";

export type BodyMention = {
  blockId: string;
  userId: UserId;
};

type CollectState = {
  seen: Set<string>;
  out: BodyMention[];
};

function collectFromInline(blockId: string, content: InlineContent, state: CollectState): void {
  for (const item of content) {
    if (item.type !== "mention") continue;
    const key = `${blockId}\0${item.props.userId}`;
    if (state.seen.has(key)) continue;
    state.seen.add(key);
    state.out.push({ blockId, userId: item.props.userId });
  }
}

const MENTION_BLOCKS: ReadonlySet<DocBlock["type"]> = new Set([
  "paragraph",
  "heading",
  "quote",
  "callout",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
]);

type TextBlock = Extract<DocBlock, { type: "paragraph" | "heading" | "quote" | "callout" | "bulletListItem" | "numberedListItem" | "checkListItem" | "toggleListItem" }>;

const hasMentions = (block: DocBlock): block is TextBlock => MENTION_BLOCKS.has(block.type);

function collectFromBlock(block: DocBlock, state: CollectState): void {
  if (block.type === "table") {
    for (const row of block.content.rows) {
      for (const cell of row.cells) {
        collectFromInline(block.id, cell, state);
      }
    }
  } else if (hasMentions(block)) {
    collectFromInline(block.id, block.content, state);
  }
  for (const child of block.children) {
    collectFromBlock(child, state);
  }
}

/** Walks `blocks` recursively (including `children` and table cells) and returns unique `(blockId, userId)` pairs. */
export function extractBodyMentions(blocks: readonly DocBlock[]): BodyMention[] {
  const state: CollectState = { seen: new Set<string>(), out: [] };
  for (const block of blocks) {
    collectFromBlock(block, state);
  }
  return state.out;
}
