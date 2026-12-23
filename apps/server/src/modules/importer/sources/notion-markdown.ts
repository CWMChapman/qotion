import { createHash } from "node:crypto";
import type { ImportBlock, ImportInline } from "@tn/core/contracts";
import { splitCalloutIcon } from "@tn/core/domain";

// Notion-flavoured Markdown (what the Notion `fetch` tool returns and what `bodies/*.md` holds) to ImportBlock[].
// One non-empty line = one block, like Notion.
// Depends only on @tn/core so the fixture source and the Notion API source share it.

/** Hosts whose images are Notion-hosted files we may download. */
const NOTION_HOSTS: ReadonlySet<string> = new Set([
  "prod-files-secure.s3.us-west-2.amazonaws.com",
  "s3.us-west-2.amazonaws.com",
  "file.notion.so",
  "img.notionusercontent.com",
]);

type Marks = { bold?: true; italic?: true; strike?: true; code?: true };
type MarkFlags = Partial<Record<MarkKey, boolean | undefined>>;
type MarkKey = keyof Marks;
const MARK_ORDER: readonly MarkKey[] = ["bold", "italic", "strike", "code"];
const TAG_MARKS: Readonly<Record<string, MarkKey>> = { b: "bold", strong: "bold", i: "italic", em: "italic", s: "strike", code: "code" };
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
const TAG_RE = /^<(\/?)(b|strong|i|em|s|code)>/;
const LINK_RE = /^\[([^\]]*)\]\(([^)\s]+)\)/;
const IMAGE_TAG = /^<image\s+source="([^"]*)"[^>]*?(?:\/>|>(.*?)<\/image>)$/;
const SPAN_TAG = /<span\b[^>]*>|<\/span>/g;
/** A reference to a file inside Notion that only the API can resolve to a download URL. */
const FILE_BLOCK_SCHEME = "notion-file-block:";
const IMAGE_NOT_IMPORTED = "Image not imported, re-run with --source api";
/** A line that is Notion's empty paragraph. */
const EMPTY_TAG = /^(?:<(?:p|empty-block)\s*\/>|<p>\s*<\/p>)$/;
/** What `unwrapHtmlLines` leaves for an empty paragraph; source text cannot contain NUL. */
const EMPTY_LINE = "\u0000empty";
/** One or more `<p>…</p>` on one line, and each of them. */
const P_LINE = /^(?:<p>(?:(?!<\/?p>).)*<\/p>\s*)+$/;
const P_PAIR = /<p>((?:(?!<\/?p>).)*)<\/p>/g;
const WRAPPER_TAG = /^<(\/?)(p|ol|ul|li)(?:\s[^<>]*)?>$/;

type Token =
  | { kind: "text"; text: string; len: number }
  | { kind: "newline"; len: number }
  | { kind: "mark"; key: MarkKey; on: boolean | null; len: number }
  | { kind: "link"; label: string; href: string; len: number };

/** Markup tokens: <br>, tags, `**`, links and backticks. Null when `rest` starts with none of them. */
function structuralToken(rest: string): Token | null {
  const br = rest.match(/^<br\s*\/?>/);
  if (br) return { kind: "newline", len: br[0].length };
  const tag = rest.match(TAG_RE);
  if (tag) return { kind: "mark", key: TAG_MARKS[tag[2] ?? ""] ?? "code", on: tag[1] !== "/", len: tag[0].length };
  if (rest.startsWith("**")) return { kind: "mark", key: "bold", on: null, len: 2 };
  const link = rest.match(LINK_RE);
  if (link) return { kind: "link", label: link[1] ?? "", href: link[2] ?? "", len: link[0].length };
  if (rest[0] === "`") return { kind: "mark", key: "code", on: null, len: 1 };
  return null;
}

/** Next inline token at the start of `rest`: an escaped char, markup, or one plain char. */
function nextToken(rest: string): Token {
  if (rest[0] === "\\" && rest.length > 1) return { kind: "text", text: rest[1] ?? "", len: 2 };
  return structuralToken(rest) ?? { kind: "text", text: rest[0] ?? "", len: 1 };
}

const sameMarks = (a: MarkFlags, b: MarkFlags): boolean => MARK_ORDER.every((k) => Boolean(a[k]) === Boolean(b[k]));

function pushText(out: ImportInline[], text: string, marks: Marks): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === "text" && sameMarks(last, marks)) last.text += text;
  else out.push({ type: "text", text, ...marks });
}

/** Link label → text runs, carrying the marks active around the link. */
function linkRun(href: string, label: string, marks: Marks): ImportInline {
  const content = parseInline(label)
    .flatMap((x) => (x.type === "text" ? [x] : []))
    .map((t) => ({ ...t, ...marks }));
  return { type: "link", href, content };
}

/** Inline Notion Markdown → ImportInline[] (styled text runs and links). */
function parseInline(src: string): ImportInline[] {
  const out: ImportInline[] = [];
  const marks: Marks = {};
  let buf = "";
  const flush = (): void => {
    pushText(out, buf, marks);
    buf = "";
  };
  let i = 0;
  while (i < src.length) {
    const tok = nextToken(src.slice(i));
    i += tok.len;
    if (tok.kind === "text") buf += tok.text;
    else if (tok.kind === "newline") buf += "\n";
    else if (tok.kind === "mark") {
      flush();
      const on = tok.on ?? !marks[tok.key];
      if (on) marks[tok.key] = true;
      else delete marks[tok.key];
    } else {
      flush();
      out.push(linkRun(tok.href, tok.label, marks));
    }
  }
  flush();
  return out;
}

/** `![alt](url)` → image block; null when the URL does not parse (the line stays a paragraph). */
function imageBlock(alt: string, url: string): ImportBlock | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const kind = NOTION_HOSTS.has(parsed.hostname) ? "notion-hosted" : "external";
  const notionBlockId = `md:${createHash("sha1").update(`${parsed.origin}${parsed.pathname}`).digest("hex")}`;
  return { type: "image", image: { kind, url, notionBlockId, ...(alt ? { caption: alt } : {}) } };
}

/** Both image syntaxes (`![alt](url)` and `<image source="url">caption</image>`); null when the line is neither. */
function imageLine(line: string): ImportBlock | null {
  const markdown = line.match(IMAGE_LINE);
  const tag = markdown ? null : line.match(IMAGE_TAG);
  if (!markdown && !tag) return null;
  const url = (markdown ? markdown[2] : tag?.[1]) ?? "";
  const caption = (markdown ? markdown[1] : tag?.[2]) ?? "";
  if (!url.startsWith(FILE_BLOCK_SCHEME)) return imageBlock(caption, url);
  const content: ImportInline[] = caption
    ? [{ type: "text", text: `${IMAGE_NOT_IMPORTED}: ` }, ...parseInline(caption)]
    : [{ type: "text", text: IMAGE_NOT_IMPORTED }];
  return { type: "paragraph", content };
}

/** Drops Notion's comment anchors (`<span discussion-urls="…">`), keeping the text inside; other spans stay. */
function unwrapDiscussionSpans(md: string): string {
  const open: boolean[] = [];
  return md.replace(SPAN_TAG, (tag) => {
    if (tag === "</span>") return open.pop() === true ? "" : tag;
    const anchor = /\sdiscussion-urls=/.test(tag);
    open.push(anchor);
    return anchor ? "" : tag;
  });
}

/** `<p>a</p> <p>b</p>` is a line per paragraph, each at the source indent; any other line is itself. */
function paragraphLines(line: string): string[] {
  const trimmed = line.trim();
  if (!P_LINE.test(trimmed)) return [line];
  const indent = line.slice(0, line.length - line.trimStart().length);
  return [...trimmed.matchAll(P_PAIR)].map((m) => indent + (m[1] ?? ""));
}

type HtmlState = { lists: string[]; marker: string; fenced: boolean };

/** A wrapper tag emits no line: it opens or closes a list, or sets the marker for an `<li>`'s first line. */
function applyWrapper(state: HtmlState, [, slash, name = ""]: RegExpMatchArray): void {
  if (name === "li") state.marker = slash ? "" : state.lists.at(-1) === "ol" ? "1. " : "- ";
  else if (name === "p") return;
  else if (slash) state.lists.pop();
  else state.lists.push(name);
}

/** The lines one source line stands for. */
function unwrapHtmlLine(state: HtmlState, line: string): string[] {
  const trimmed = line.trim();
  const fence = /^```[^`]*$/.test(trimmed); // not a one-line ```span```, which closes itself
  if (fence) state.fenced = !state.fenced;
  if (trimmed === "") return [line];
  if (state.fenced || fence) {
    state.marker = ""; // code is never a list item
    return [line];
  }
  if (EMPTY_TAG.test(trimmed)) return [EMPTY_LINE];
  const wrapper = trimmed.match(WRAPPER_TAG);
  if (wrapper) {
    applyWrapper(state, wrapper);
    return [];
  }
  const [first = "", ...others] = paragraphLines(line);
  const marked = state.marker + first;
  state.marker = "";
  return [marked, ...others];
}

/**
 * Resolves HTML lines the export leaks: `<p />` is an empty paragraph, `<p>`/list wrappers go away and the first line
 * of an `<li>` becomes a list item. Lines in fenced code, and tags inside a line (inline code), are left as they are.
 */
function unwrapHtmlLines(lines: readonly string[]): string[] {
  const state: HtmlState = { lists: [], marker: "", fenced: false };
  return lines.flatMap((line) => unwrapHtmlLine(state, line));
}

function headingLevel(hashes: string): 1 | 2 | 3 {
  return hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
}

type BlockRule = { re: RegExp; build: (m: RegExpMatchArray) => ImportBlock };

/** Block-level rules, tried in order on the line; the first match wins. */
const BLOCK_RULES: readonly BlockRule[] = [
  {
    re: /^(#{1,3})\s+(.*)$/,
    build: (m) => ({ type: "heading", level: headingLevel(m[1] ?? ""), content: parseInline(m[2] ?? "") }),
  },
  {
    re: /^\s*[-*]\s+\[( |x|X)\](?:\s+(.*))?$/,
    build: (m) => ({ type: "checkListItem", checked: (m[1] ?? "").toLowerCase() === "x", content: parseInline(m[2] ?? "") }),
  },
  { re: /^\s*\d+\.\s+(.*)$/, build: (m) => ({ type: "numberedListItem", content: parseInline(m[1] ?? "") }) },
  { re: /^\s*[-*•]\s+(.*)$/, build: (m) => ({ type: "bulletListItem", content: parseInline(m[1] ?? "") }) },
];

/** One non-empty source line → one block. */
function lineToBlock(line: string): ImportBlock {
  if (line === EMPTY_LINE) return { type: "paragraph", content: [] };
  const trimmed = line.trim();
  if (/^(---|\*\*\*)$/.test(trimmed)) return { type: "divider" };
  const img = imageLine(trimmed);
  if (img) return img;
  for (const rule of BLOCK_RULES) {
    const m = line.match(rule.re);
    if (m) return rule.build(m);
  }
  return { type: "paragraph", content: parseInline(line) };
}

/** The lines inside Notion's exported `<aside>`: the first text is the callout's own (after its icon), the rest nest. */
function calloutBlock(lines: readonly string[]): ImportBlock {
  const start = lines.findIndex((line) => line !== EMPTY_LINE);
  const [first = "", ...rest] = start === -1 ? [] : lines.slice(start);
  const split = splitCalloutIcon(first);
  const { icon } = split;
  let { text } = split;
  // An icon on a line of its own (Notion's `<img …/>`): the next plain line is the callout's text.
  // An image line is never that text, even when it becomes a placeholder paragraph.
  const next = rest[0];
  if (icon !== undefined && text === "" && next !== undefined && imageLine(next.trim()) === null && lineToBlock(next).type === "paragraph") {
    text = rest.shift()?.trimStart() ?? "";
  }
  const children = rest.map(lineToBlock);
  return {
    type: "callout",
    icon: icon ?? "💡",
    content: parseInline(text),
    ...(children.length > 0 ? { children } : {}),
  };
}

/** Notion-flavoured Markdown body → ImportBlock[]. Blank source lines are skipped; `<p />` is an empty paragraph. */
export function notionMarkdownToBlocks(md: string): ImportBlock[] {
  const out: ImportBlock[] = [];
  let aside: string[] | null = null;
  for (const raw of unwrapHtmlLines(unwrapDiscussionSpans(md.replace(/\r\n/g, "\n")).split("\n"))) {
    let line = raw.trimEnd();
    if (aside === null && line.trimStart().startsWith("<aside>")) {
      aside = [];
      line = line.trimStart().slice("<aside>".length);
    }
    const closes = aside !== null && line.endsWith("</aside>");
    if (closes) line = line.slice(0, -"</aside>".length).trimEnd();
    if (line.trim() !== "") {
      if (aside === null) out.push(lineToBlock(line));
      else aside.push(line);
    }
    if (closes && aside !== null) {
      out.push(calloutBlock(aside));
      aside = null;
    }
  }
  // An unclosed <aside> keeps its lines as ordinary blocks.
  return aside === null ? out : [...out, ...aside.map(lineToBlock)];
}
