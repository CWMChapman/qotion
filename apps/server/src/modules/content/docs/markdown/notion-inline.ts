// Notion-flavoured Markdown's inline tags (what Notion's `fetch` returns), rewritten into plain Markdown before
// BlockNote parses it. Dates and empty paragraphs become sentinels that `notion-tokens.ts` turns back into content.
import { PageId } from "@tn/core/contracts";
import { dateToken, EMPTY_PARAGRAPH, fileToken, pageToken } from "./notion-tokens.ts";

const ATTR = /([\w-]+)\s*=\s*"([^"]*)"/g;
/** `<p />`, `<p></p>` and `<empty-block/>`: Notion's empty paragraph. */
const EMPTY_TAG = /^(?:<(?:p|empty-block)\s*\/>|<p(?:\s[^>]*)?>\s*<\/p>|<empty-block>\s*<\/empty-block>)$/;
/** A whole line in `<p color="…">…</p>`: the text stays, the wrapper goes. */
const P_LINE = /^<p(?:\s[^>]*)?>(.*)<\/p>$/;
/** Notion's older block attributes at the end of a line, such as `{color="red"}`. */
const BLOCK_ATTRS = /\s*\{(?:[\w-]+="[^"]*"\s*)+\}\s*$/;
const DATE_TAG = /<(?:mention-date|date)\b([^>]*?)(?:\/>|>(?:[^<]*)<\/(?:mention-date|date)>)/g;
const MENTION_TAG = /<(mention(?:-[\w-]+)?)\b([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g;
const MEDIA_TAG = /<(image|file|pdf|audio|video|embed|bookmark)\b([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g;
const REF_TAG = /<(page|database)\b([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
/** A line that is one media, page or database tag: a block of its own in Notion, so it must not join a paragraph. */
const BLOCK_TAG_LINE = /^<(image|file|pdf|audio|video|embed|bookmark|page|database)\b[^<]*(?:\/>|>[^<]*<\/\1>)$/;

function attrsOf(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(ATTR)) out[m[1] ?? ""] = m[2] ?? "";
  return out;
}

/** Text that Markdown must not read as markup (mention labels are literal in Notion's Markdown). */
function escapeText(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, "\\$&");
}

/** The URL when it is an absolute https one, else undefined. */
const httpsUrl = (url: string | undefined): string | undefined => (url !== undefined && /^https:\/\/\S+$/i.test(url) ? url : undefined);

function link(label: string, url: string): string {
  return `[${escapeText(label)}](<${url.replace(/[<>]/g, encodeURIComponent)}>)`;
}

/** One end of a date: an ISO day becomes a date mention, anything else stays as text; a time follows as text. */
function dateEnd(day: string | undefined, time: string | undefined): string {
  if (day === undefined || day === "") return "";
  const iso = ISO_DATE.exec(day)?.[0];
  const text = iso === undefined ? escapeText(day) : dateToken(iso);
  return time === undefined || time === "" ? text : `${text} ${escapeText(time)}`;
}

function dateTag(raw: string): string {
  const a = attrsOf(raw);
  const start = dateEnd(a.start, a["start-time"]);
  const end = dateEnd(a.end, a["end-time"]);
  return end === "" ? start : `${start} → ${end}`;
}

/**
 * A page of our own, named by id (what the Markdown export writes), becomes a page link. Other page, user and
 * database mentions keep their label as plain text; without one, an https target becomes a link.
 */
function mentionTag(kind: string, raw: string, label: string | undefined): string {
  const { id, url } = attrsOf(raw);
  const pageId = PageId.safeParse(id);
  if (kind === "mention-page" && pageId.success) return pageToken(pageId.data);
  const https = httpsUrl(url);
  if (label !== undefined && label.trim() !== "") return escapeText(label);
  if (https !== undefined) return link(https, https);
  return kind === "mention-user" || url?.startsWith("user://") === true ? "@user" : "";
}

/** `/api/v1/files/<id>`: a file already stored here (an MCP write downloads https images to one first). */
const OWN_FILE = /^\/api\/v1\/files\/[0-9a-f-]{36}$/i;

/**
 * An image stored here becomes an image block; an external https file becomes a link; a Notion-hosted one cannot be
 * fetched, so it is marked as not imported.
 */
const mediaNoun = (kind: string): string => (kind === "image" || kind === "pdf" || kind === "video" || kind === "audio" ? kind : "file");

const ownImage = (kind: string, url: string | undefined): url is string => kind === "image" && url !== undefined && OWN_FILE.test(url);
/** A non-image file already stored here: it becomes a `file` block, not a link. */
const ownFile = (kind: string, url: string | undefined): url is string =>
  (kind === "file" || kind === "pdf" || kind === "video" || kind === "audio") && url !== undefined && OWN_FILE.test(url);

function mediaTag(kind: string, raw: string, caption: string | undefined): string {
  const a = attrsOf(raw);
  const given = a.source ?? a.src ?? a.url;
  const label = caption?.trim() ?? "";
  if (ownImage(kind, given)) return `![${label.replace(/[\\[\]]/g, "\\$&")}](${given})`;
  if (ownFile(kind, given)) return fileToken(label === "" ? "file" : label, given);
  const source = httpsUrl(given);
  if (source !== undefined) return link(label === "" ? source : label, source);
  const note = `*(${mediaNoun(kind)} not imported)*`;
  return label === "" ? note : `${escapeText(label)} ${note}`;
}

/** A child page or database: a link to it when it has an https URL, else its title. */
function refTag(raw: string, title: string | undefined): string {
  const url = httpsUrl(attrsOf(raw).url);
  const label = title?.trim() ?? "";
  if (url !== undefined) return link(label === "" ? url : label, url);
  return escapeText(label);
}

/** One line of Notion-flavoured Markdown (outside code fences) as plain Markdown. */
export function rewriteNotionLine(line: string): string {
  const trimmed = line.trim();
  if (EMPTY_TAG.test(trimmed)) return `\n${EMPTY_PARAGRAPH}\n`;
  const indent = line.slice(0, line.length - line.trimStart().length);
  const body = (P_LINE.exec(trimmed)?.[1] ?? trimmed).replace(BLOCK_ATTRS, "");
  const rewritten = body
    .replace(DATE_TAG, (_m, raw: string) => dateTag(raw))
    .replace(MENTION_TAG, (...m: string[]) => mentionTag(m[1] ?? "", m[2] ?? "", m[3]))
    .replace(MEDIA_TAG, (...m: string[]) => mediaTag(m[1] ?? "", m[2] ?? "", m[3]))
    .replace(REF_TAG, (...m: string[]) => refTag(m[2] ?? "", m[3]));
  if (trimmed === "") return line;
  return BLOCK_TAG_LINE.test(trimmed) ? `\n${indent}${rewritten}\n` : indent + rewritten;
}
