import { z } from "zod";
import { PageId, UserId } from "../ids.ts";
import { isAllowedHref } from "./links.ts";

const COLOR = z.string().max(32);

export const InlineStyles = z
  .object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    code: z.boolean().optional(),
    textColor: COLOR.optional(),
    backgroundColor: COLOR.optional(),
  })
  .meta({ id: "DocInlineStyles", description: "Text styles of an inline run", examples: [{ bold: true }] });

export const InlineText = z
  .object({ type: z.literal("text"), text: z.string().max(100_000), styles: InlineStyles })
  .meta({
    id: "DocInlineText",
    description: "A run of text with styles",
    examples: [{ type: "text", text: "Hello", styles: { bold: true } }],
  });
export type InlineText = z.infer<typeof InlineText>;

export const InlineLink = z
  .object({
    type: z.literal("link"),
    href: z.string().refine(isAllowedHref, { message: "Link must be http, https or mailto" }),
    content: z.array(InlineText).max(1_000),
  })
  .meta({
    id: "DocInlineLink",
    description: "A link; the href is limited to http, https and mailto",
    examples: [{ type: "link", href: "https://example.com", content: [{ type: "text", text: "site", styles: {} }] }],
  });

export const InlineMention = z
  .object({ type: z.literal("mention"), props: z.object({ userId: UserId }) })
  .meta({
    id: "DocInlineMention",
    description: "A mention of a workspace member",
    examples: [{ type: "mention", props: { userId: "01950000-0000-7000-8000-000000000001" } }],
  });

export const InlinePageMention = z
  .object({ type: z.literal("pageMention"), props: z.object({ pageId: PageId }) })
  .meta({
    id: "DocInlinePageMention",
    description: "A link to a page by id; the title is resolved at render time",
    examples: [{ type: "pageMention", props: { pageId: "01950000-0000-7000-8000-000000000002" } }],
  });

export const InlineDateMention = z
  .object({ type: z.literal("dateMention"), props: z.object({ date: z.iso.date() }) })
  .meta({
    id: "DocInlineDateMention",
    description: "A date mention (date only); shown relative to the reader's day",
    examples: [{ type: "dateMention", props: { date: "2026-12-10" } }],
  });

export const InlineContent = z
  .array(z.discriminatedUnion("type", [InlineText, InlineLink, InlineMention, InlinePageMention, InlineDateMention]))
  .max(2_000)
  .meta({ id: "DocInlineContent", description: "Inline content of a text block", examples: [[]] });
export type InlineContent = z.infer<typeof InlineContent>;
