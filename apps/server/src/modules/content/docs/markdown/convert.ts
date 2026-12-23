import { DOC_LIMITS, type DocBlock } from "@tn/core/contracts";
import { splitCalloutIcon } from "@tn/core/domain";
import { AppError } from "../../../../errors.ts";
import { getServerDocEditor, type ServerPartialBlock } from "../blocks/convert.ts";
import { rewriteNotionLine } from "./notion-inline.ts";
import { resolveNotionTokens } from "./notion-tokens.ts";
import { parseNotionTree, type Container, type TextLine, type TreeItem } from "./notion-tree.ts";
import { sanitizeBlocks } from "./sanitize.ts";

/**
 * Markdown, including Notion-flavoured Markdown (what Notion's `fetch` returns), to sanitized blocks. Callouts and
 * toggles keep their structure, columns are flattened in order, and dates become date mentions.
 */
export async function markdownToBlocks(md: string): Promise<DocBlock[]> {
  if (Buffer.byteLength(md, "utf8") > DOC_LIMITS.maxMarkdownBytes) {
    throw new AppError("DOC_TOO_LARGE", "Markdown exceeds maximum allowed size");
  }
  const raw = await itemsToBlocks(parseNotionTree(md));
  return sanitizeBlocks(resolveNotionTokens(raw));
}

const COLORS: ReadonlySet<string> = new Set(["gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unexpected container: ${String(value)}`);
}

/** Notion's `color="blue"` is a text colour and `color="blue_bg"` a background. */
function colorProps(color: string | undefined): Record<string, string> {
  if (color === undefined) return {};
  const background = color.endsWith("_bg");
  const name = background ? color.slice(0, -3) : color;
  if (!COLORS.has(name)) return {};
  return background ? { backgroundColor: name } : { textColor: name };
}

async function parseLines(lines: readonly TextLine[]): Promise<unknown[]> {
  const text = lines.map((l) => (l.code ? l.text : rewriteNotionLine(l.text))).join("\n");
  return text.trim() === "" ? [] : getServerDocEditor().tryParseMarkdownToBlocks(text);
}

async function itemsToBlocks(items: readonly TreeItem[]): Promise<unknown[]> {
  const out: unknown[] = [];
  let run: TextLine[] = [];
  for (const item of items) {
    if (item.kind === "line") {
      run.push(item);
      continue;
    }
    out.push(...(await parseLines(run)), ...(await containerBlocks(item)));
    run = [];
  }
  out.push(...(await parseLines(run)));
  return out;
}

async function containerBlocks(c: Container): Promise<unknown[]> {
  switch (c.tag) {
    case "columns":
    case "column":
      return itemsToBlocks(c.items);
    case "aside":
    case "callout":
      return [await calloutBlock(c)];
    case "toggle":
    case "details":
      return [await toggleBlock(c)];
    default:
      return assertNever(c.tag);
  }
}

/** The title, or else the body's first paragraph or heading, is the block's text; everything else nests inside it. */
async function headAndChildren(title: string | undefined, items: readonly TreeItem[]): Promise<{ content: unknown; children: unknown[] }> {
  const head = title === undefined ? [] : await parseLines([{ kind: "line", text: title, code: false }]);
  const blocks = [...head, ...(await itemsToBlocks(items))];
  const [first, ...rest] = blocks;
  if (!isRecord(first) || (first.type !== "paragraph" && first.type !== "heading")) return { content: [], children: blocks };
  const nested = Array.isArray(first.children) ? first.children : [];
  return { content: first.content ?? [], children: [...nested, ...rest] };
}

/** Without an `icon` attribute (`<aside>`), a leading emoji on the callout's first text is its icon. */
function leadingIcon(c: Container): { icon: string | undefined; title: string | undefined; items: TreeItem[] } {
  if (c.attrs.icon !== undefined) return { icon: splitCalloutIcon(c.attrs.icon).icon, title: c.title, items: c.items };
  if (c.title !== undefined) {
    const split = splitCalloutIcon(c.title);
    return { icon: split.icon, title: split.text, items: c.items };
  }
  const at = c.items.findIndex((i) => i.kind === "line" && i.text.trim() !== "");
  const first = c.items[at];
  if (first?.kind !== "line") return { icon: undefined, title: undefined, items: c.items };
  const split = splitCalloutIcon(first.text);
  const items = c.items.map((item, i) => (i === at ? { ...first, text: split.text } : item));
  return { icon: split.icon, title: undefined, items };
}

async function calloutBlock(c: Container): Promise<unknown> {
  const { icon, title, items } = leadingIcon(c);
  const { content, children } = await headAndChildren(title, items);
  const props = { ...colorProps(c.attrs.color), ...(icon === undefined ? {} : { icon }) };
  return { id: crypto.randomUUID(), type: "callout", props, content, children };
}

/** Qotion has no toggle heading: its text is bold instead. */
function bold(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  return content.map((item) => {
    if (!isRecord(item)) return item;
    if (item.type === "text") return { ...item, styles: { ...(isRecord(item.styles) ? item.styles : {}), bold: true } };
    return item.type === "link" ? { ...item, content: bold(item.content) } : item;
  });
}

async function toggleBlock(c: Container): Promise<unknown> {
  const { content, children } = await headAndChildren(c.title, c.items);
  const text = c.attrs.heading === undefined ? content : bold(content);
  return { id: crypto.randomUUID(), type: "toggleListItem", props: colorProps(c.attrs.color), content: text, children };
}

export async function blocksToMarkdown(blocks: readonly ServerPartialBlock[]): Promise<string> {
  return getServerDocEditor().blocksToMarkdownLossy([...blocks]);
}
