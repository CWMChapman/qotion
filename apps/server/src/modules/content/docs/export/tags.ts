import { yDocToBlocks, type ServerBlock, type ServerInlineContent, type ServerPartialBlock } from "../blocks/convert.ts";
import { blocksToMarkdown } from "../markdown/convert.ts";
import * as Y from "yjs";
import type { PageId } from "@tn/core/contracts";
import type { ScopedRead } from "../../../../db/scoped.ts";
import { readDoc } from "../store/repo.ts";

/**
 * The Markdown a reader wants for content Markdown itself has no form for. Each result is written as it is, never
 * escaped. A writer that is left out keeps what BlockNote's exporter does: a label for a mention, nothing for a database.
 */
export type MarkdownTags = {
  file(url: string, name: string): string;
  page(pageId: string): string;
  date(isoDay: string): string;
  person?(userId: string): string;
  database?(databaseId: string): string;
  /** Where an image is read from; the stored URL when left out. */
  imageUrl?(url: string): string;
};

type Out = { stem: string; written: string[]; tags: MarkdownTags };
type TextRun = Extract<ServerInlineContent[number], { type: "text" }>;

// Each tagged piece becomes a plain placeholder text, swapped for its tag once the Markdown is built, so the tag is
// never escaped. The placeholder's stem occurs nowhere in the page's own text, so body text that looks like a
// placeholder is never replaced.

function placeholderStem(blocks: readonly ServerBlock[]): string {
  const text = JSON.stringify(blocks);
  let n = 0;
  while (text.includes(`tntag${n}x`)) n += 1;
  return `tntag${n}x`;
}

function placeholder(tag: string, out: Out): TextRun {
  const index = out.written.push(tag) - 1;
  return { type: "text", text: `${out.stem}${index}tn`, styles: {} };
}

function replaceInline(items: ServerInlineContent, out: Out): ServerInlineContent {
  return items.map((item) => {
    if (item.type === "pageMention" && "pageId" in item.props) return placeholder(out.tags.page(item.props.pageId), out);
    if (item.type === "dateMention" && "date" in item.props) return placeholder(out.tags.date(item.props.date), out);
    if (item.type === "mention" && "userId" in item.props && out.tags.person !== undefined) return placeholder(out.tags.person(item.props.userId), out);
    return item;
  });
}

function replaceContent(block: ServerBlock, out: Out): ServerPartialBlock {
  if (block.type === "image" && out.tags.imageUrl !== undefined) return { ...block, props: { ...block.props, url: out.tags.imageUrl(block.props.url) } };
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

/** The tag a whole block is written as, or null for a block Markdown can show. */
function blockTag(block: ServerBlock, { tags }: Out): string | null {
  if (block.type === "file") return tags.file(block.props.url, block.props.name);
  if (block.type === "databaseView" && tags.database !== undefined) return tags.database(block.props.databaseId);
  return null;
}

function replaceTagged(blocks: readonly ServerBlock[], out: Out): ServerPartialBlock[] {
  return blocks.map((block) => {
    const children = replaceTagged(block.children, out);
    const tag = blockTag(block, out);
    if (tag === null) return { ...replaceContent(block, out), children };
    return { id: block.id, type: "paragraph", props: {}, content: [placeholder(tag, out)], children };
  });
}

function restoreTags(markdown: string, out: Out): string {
  if (out.written.length === 0) return markdown;
  const pattern = new RegExp(`${out.stem}(\\d+)tn`, "g");
  return markdown.replace(pattern, (whole: string, index: string) => out.written[Number(index)] ?? whole);
}

export async function taggedMarkdown(blocks: readonly ServerBlock[], tags: MarkdownTags): Promise<string> {
  const out: Out = { stem: placeholderStem(blocks), written: [], tags };
  return restoreTags(await blocksToMarkdown(replaceTagged(blocks, out)), out);
}

/** The stored body of a page as blocks; none when it has no `page_docs` row. The caller has checked `page.read`. */
export async function readBodyBlocks(read: ScopedRead, pageId: PageId): Promise<ServerBlock[]> {
  const row = await readDoc(read, pageId);
  if (row === null) return [];
  const doc = new Y.Doc();
  Y.applyUpdate(doc, row.ydoc);
  return yDocToBlocks(doc);
}
