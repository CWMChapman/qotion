import { mapOutsideCode } from "./markdown-code.ts";

// The https images of agent Markdown: `![alt](url)`, Notion's `<image source>` and HTML `<img src>`, outside code.

/** `notion` is Notion's `<image source>` tag, which stays a tag so the converter keeps it a block of its own. */
export type FoundImage = { kind: "markdown" | "notion" | "html"; url: string; alt: string };
/** The replacement for one image, or undefined to keep the original text. */
export type Rewrite = (image: FoundImage) => string | undefined;

const HTTPS = /^https:\/\/\S+$/i;
// The destination is `<...>` or a run without spaces whose parentheses balance (one level deep, as in Wikipedia's
// `File:Foo_(bar).png`); an optional title follows.
const MD_IMAGE = /!\[([^\]]*)\]\(\s*(?:<([^<>\n]*)>|((?:[^()\s<>]|\([^()\s<>]*\))+))(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g;
const NOTION_IMAGE = /<image\b([^>]*?)(?:\/>|>([^<]*)<\/image>)/g;
const HTML_IMG = /<img\b[^>]*>/gi;
const ATTR = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|quot|apos|lt|gt));/g;
const NAMED: Readonly<Record<string, string>> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

function fromCodePoint(code: number, whole: string): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

/** An attribute value as the browser reads it: `&amp;`, `&quot;`, `&#39;`, `&lt;`, `&gt;` and numeric references. */
export function decodeEntities(value: string): string {
  return value.replace(ENTITY, (...m: string[]) => {
    const [whole = "", dec, hex, name] = m;
    if (dec !== undefined) return fromCodePoint(Number.parseInt(dec, 10), whole);
    if (hex !== undefined) return fromCodePoint(Number.parseInt(hex, 16), whole);
    return NAMED[name ?? ""] ?? whole;
  });
}

function attrsOf(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(ATTR)) out[(m[1] ?? "").toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? "");
  return out;
}

function rewriteText(text: string, rewrite: Rewrite): string {
  const keepOr = (whole: string, image: FoundImage): string => (HTTPS.test(image.url) ? (rewrite(image) ?? whole) : whole);
  return text
    .replace(MD_IMAGE, (...m: string[]) => {
      const [whole = "", alt = "", angled, bare] = m;
      return keepOr(whole, { kind: "markdown", url: angled ?? bare ?? "", alt });
    })
    .replace(NOTION_IMAGE, (whole: string, raw: string, caption: string | undefined) => {
      const a = attrsOf(raw);
      return keepOr(whole, { kind: "notion", url: a["source"] ?? a["src"] ?? a["url"] ?? "", alt: caption?.trim() ?? "" });
    })
    .replace(HTML_IMG, (whole: string) => {
      const a = attrsOf(whole);
      return keepOr(whole, { kind: "html", url: a["src"] ?? "", alt: a["alt"] ?? "" });
    });
}

/** Applies `rewrite` to every https image (`![]()`, Notion's `<image>`, `<img>`) outside code. */
export function rewriteRemoteImages(md: string, rewrite: Rewrite): string {
  return mapOutsideCode(md, (text) => rewriteText(text, rewrite));
}

/** The distinct https image URLs of `md`, in order of appearance. */
export function findRemoteImages(md: string): string[] {
  const urls = new Set<string>();
  rewriteRemoteImages(md, ({ url }) => {
    urls.add(url);
    return undefined;
  });
  return [...urls];
}

// Attachments: Notion's `<file|pdf|video|audio source="https://...">name</file>` tags, outside code. Only these are
// downloaded; a plain link stays a link (ADR 0014).

export const ATTACHMENT_KINDS = ["file", "pdf", "video", "audio"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export type FoundAttachment = { kind: AttachmentKind; url: string; name: string };
/** The replacement for one attachment, or undefined to keep the original text. */
export type AttachmentRewrite = (attachment: FoundAttachment) => string | undefined;

const ATTACHMENT_TAG = /<(file|pdf|video|audio)\b([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g;

function attachmentKind(raw: string): AttachmentKind | null {
  return ATTACHMENT_KINDS.find((kind) => kind === raw) ?? null;
}

function rewriteAttachmentsText(text: string, rewrite: AttachmentRewrite): string {
  return text.replace(ATTACHMENT_TAG, (...m: string[]) => {
    const [whole = "", rawKind = "", rawAttrs = "", caption] = m;
    const kind = attachmentKind(rawKind);
    if (kind === null) return whole;
    const a = attrsOf(rawAttrs);
    const url = a["source"] ?? a["src"] ?? a["url"] ?? "";
    if (!HTTPS.test(url)) return whole;
    return rewrite({ kind, url, name: caption?.trim() ?? "" }) ?? whole;
  });
}

/** Applies `rewrite` to every https attachment tag outside code. */
export function rewriteRemoteAttachments(md: string, rewrite: AttachmentRewrite): string {
  return mapOutsideCode(md, (text) => rewriteAttachmentsText(text, rewrite));
}

/** The distinct https attachments of `md` (same URL and name), in order of appearance. */
export function findRemoteAttachments(md: string): FoundAttachment[] {
  const seen = new Set<string>();
  const out: FoundAttachment[] = [];
  rewriteRemoteAttachments(md, (attachment) => {
    const key = `${attachment.url}\u0000${attachment.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(attachment);
    }
    return undefined;
  });
  return out;
}
