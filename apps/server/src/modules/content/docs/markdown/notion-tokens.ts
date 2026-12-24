// Sentinels that carry what Markdown cannot say through BlockNote's parser: Notion's empty paragraphs and dates.
// They use private-use characters, which Notion's Markdown never holds, and are resolved on the parsed blocks.
import { InlineDateMention, PageId } from "@tn/core/contracts";

const DATE_MARK = "";
/** The text of a paragraph that stands for Notion's empty paragraph (`<empty-block/>`, `<p />`). */
export const EMPTY_PARAGRAPH = "empty";
const DATE_SPLIT = /([^]*)/;

export const dateToken = (isoDay: string): string => `${DATE_MARK}${isoDay}${DATE_MARK}`;

const PAGE_MARK = "\uE003";
const PAGE_SPLIT = /\uE003([^\uE003]*)\uE003/;

export const pageToken = (pageId: PageId): string => `${PAGE_MARK}${pageId}${PAGE_MARK}`;
/** How a page link is written in Markdown: by id, so it reads back as the same link. */
export const pageMentionTag = (pageId: string): string => `<mention-page id="${pageId}"/>`;

const FILE_MARK = "\uE002";
const FILE_SPLIT = /\uE002([A-Za-z0-9_-]*)\uE002/;
const OWN_FILE_URL = /^\/api\/v1\/files\/[0-9a-f-]{36}$/i;

/** A file stored here: the paragraph holding only this token becomes a `file` block with `name`. */
export const fileToken = (name: string, url: string): string =>
  `${FILE_MARK}${Buffer.from(JSON.stringify({ url, name }), "utf8").toString("base64url")}${FILE_MARK}`;

function decodeFilePayload(encoded: string): { url: string; name: string } | null {
  try {
    const raw: unknown = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!isRecord(raw)) return null;
    const url = raw["url"];
    const name = raw["name"];
    if (typeof url !== "string" || !OWN_FILE_URL.test(url) || typeof name !== "string") return null;
    return { url, name };
  } catch {
    return null;
  }
}

function fileTokenData(text: string): { url: string; name: string } | null {
  const m = FILE_SPLIT.exec(text);
  if (m === null || m[0] !== text) return null;
  return decodeFilePayload(m[1] ?? "");
}

/** A paragraph whose only content is a file token becomes the `file` block it stands for. */
function fileBlockOf(block: Record<string, unknown>): Record<string, unknown> | null {
  if (block.type !== "paragraph" || !Array.isArray(block.content) || block.content.length !== 1) return null;
  const item = block.content[0];
  if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") return null;
  const data = fileTokenData(item.text);
  return data === null ? null : { ...block, type: "file", props: { url: data.url, name: data.name } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A text run with its dates as date mentions; in code or a link label a date stays as text. */
function splitDates(item: Record<string, unknown>, text: string, asText: boolean): unknown[] {
  const parts = text.split(DATE_SPLIT); // even indexes are text, odd ones the captured days
  const out: unknown[] = [];
  parts.forEach((part, i) => {
    const mention = InlineDateMention.safeParse({ type: "dateMention", props: { date: part } });
    if (i % 2 === 1 && !asText && mention.success) out.push(mention.data);
    else if (part !== "") out.push({ ...item, text: part.replaceAll(EMPTY_PARAGRAPH, "") });
  });
  return out;
}

/** A text run with its page tokens as page links (the tag itself in code or a link label), then its dates. */
function splitPages(item: Record<string, unknown>, text: string, asText: boolean): unknown[] {
  const parts = text.split(PAGE_SPLIT); // even indexes are text, odd ones the captured page ids
  return parts.flatMap((part, i): unknown[] => {
    if (i % 2 === 0) return part === "" ? [] : splitDates(item, part, asText);
    if (asText) return [{ ...item, text: pageMentionTag(part) }];
    const pageId = PageId.safeParse(part);
    return pageId.success ? [{ type: "pageMention", props: { pageId: pageId.data } }] : [];
  });
}

/** A text run with its file tokens as links (or plain name when in code/link) and its page links and dates as mentions. */
function splitFiles(item: Record<string, unknown>, text: string, asText: boolean): unknown[] {
  const parts = text.split(FILE_SPLIT); // even indexes are text, odd ones the captured base64url payload
  const out: unknown[] = [];
  parts.forEach((part, i) => {
    if (i % 2 === 0) {
      if (part !== "") out.push(...splitPages(item, part, asText));
      return;
    }
    const data = decodeFilePayload(part);
    if (data === null) return;
    out.push(
      asText
        ? { ...item, text: data.name }
        : { type: "link", href: data.url, content: [{ type: "text", text: data.name }] },
    );
  });
  return out;
}

function resolveInline(items: readonly unknown[], inLink: boolean): unknown[] {
  return items.flatMap((item): unknown[] => {
    if (!isRecord(item)) return [item];
    if (item.type === "link" && Array.isArray(item.content)) return [{ ...item, content: resolveInline(item.content, true) }];
    if (item.type !== "text" || typeof item.text !== "string") return [item];
    const code = isRecord(item.styles) && item.styles.code === true;
    return splitFiles(item, item.text, inLink || code);
  });
}

function resolveCell(cell: unknown): unknown {
  if (Array.isArray(cell)) return resolveInline(cell, false);
  if (isRecord(cell) && Array.isArray(cell.content)) return { ...cell, content: resolveInline(cell.content, false) };
  return cell;
}

function resolveContent(content: unknown): unknown {
  if (Array.isArray(content)) return resolveInline(content, false);
  if (!isRecord(content) || !Array.isArray(content.rows)) return content;
  const rows = content.rows.map((row) => (isRecord(row) && Array.isArray(row.cells) ? { ...row, cells: row.cells.map(resolveCell) } : row));
  return { ...content, rows };
}

const isEmptyMarker = (content: unknown): boolean =>
  Array.isArray(content) && content.length === 1 && isRecord(content[0]) && content[0].text === EMPTY_PARAGRAPH;

/** BlockNote keeps a Markdown image's alt in `props.name` and leaves `caption` empty; the alt is the caption. */
function resolveImageCaption(block: Record<string, unknown>): Record<string, unknown> {
  if (block.type !== "image" || !isRecord(block.props)) return block;
  const name = block.props["name"];
  const caption = block.props["caption"];
  if (typeof name !== "string" || name === "" || caption !== "") return block;
  const props: Record<string, unknown> = { ...block.props, caption: name };
  delete props["name"];
  return { ...block, props };
}

/** Parsed blocks with their sentinels resolved: empty paragraphs, page links, dates as date mentions, image captions, stored files. */
export function resolveNotionTokens(blocks: readonly unknown[]): unknown[] {
  return blocks.map((block) => {
    if (!isRecord(block)) return block;
    const file = fileBlockOf(block);
    if (file !== null) return file;
    const base = resolveImageCaption(block);
    const children = Array.isArray(base.children) ? resolveNotionTokens(base.children) : base.children;
    const content = isEmptyMarker(base.content) ? [] : resolveContent(base.content);
    return { ...base, content, children };
  });
}
