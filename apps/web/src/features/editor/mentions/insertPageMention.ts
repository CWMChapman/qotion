export interface PageMentionContent {
  type: "pageMention";
  props: { pageId: string };
}

interface PageRowBlock {
  type: "paragraph";
  content: PageMentionContent[];
}

/** The part of the BlockNote editor a page mention needs. */
export interface PageMentionEditor {
  getTextCursorPosition(): { block: { id: string; type: string; content?: unknown } };
  updateBlock(id: string, update: PageRowBlock): unknown;
  insertBlocks(blocks: PageRowBlock[], referenceId: string, placement: "after"): unknown;
  insertInlineContent(content: PageMentionContent[]): void;
}

/**
 * Inserts a `pageMention` carrying only the page id. With `asBlock` it becomes a row of its own: the current block
 * when that is an empty paragraph, otherwise a new paragraph below it.
 */
export function insertPageMention(editor: PageMentionEditor, pageId: string, opts: { asBlock?: boolean } = {}): void {
  const mention: PageMentionContent = { type: "pageMention", props: { pageId } };
  if (opts.asBlock !== true) {
    editor.insertInlineContent([mention]);
    return;
  }
  const { block } = editor.getTextCursorPosition();
  const row: PageRowBlock = { type: "paragraph", content: [mention] };
  const empty = block.type === "paragraph" && Array.isArray(block.content) && block.content.length === 0;
  if (empty) editor.updateBlock(block.id, row);
  else editor.insertBlocks([row], block.id, "after");
}
