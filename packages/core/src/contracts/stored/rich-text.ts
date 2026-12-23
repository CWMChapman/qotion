import { z } from "zod";
import { SafeUrl } from "./url.ts";

const MAX_SPANS = 2_000;

export const RichTextSpan = z
  .object({
    text: z.string().max(10_000),
    href: SafeUrl.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    code: z.boolean().optional(),
    strike: z.boolean().optional(),
  })
  .meta({ id: "RichTextSpan", description: "A run of text with optional link and marks" });
export type RichTextSpan = z.infer<typeof RichTextSpan>;

export const RichText = z
  .array(RichTextSpan)
  .max(MAX_SPANS)
  .meta({ id: "RichText", description: "Inline rich text (title and text property values)" });
export type RichText = z.infer<typeof RichText>;

const SpanRead = z.looseObject({ text: z.string().max(10_000), href: z.unknown().optional() });
const MARKS = ["bold", "italic", "code", "strike"] as const;

/**
 * Tolerant reader for stored title/text values: keeps every readable span's text and unknown marks, drops an
 * `href` that is not a SafeUrl (for display) and a span without text. Null when it is not a list at all.
 */
export function parseRichText(raw: unknown): RichText | null {
  if (!Array.isArray(raw) || raw.length > MAX_SPANS) return null;
  const spans: RichText = [];
  const items: unknown[] = raw;
  for (const item of items) {
    const span = SpanRead.safeParse(item);
    if (!span.success) continue;
    const { href, ...rest } = span.data;
    const safe = SafeUrl.safeParse(href);
    const out: Record<string, unknown> = { ...rest };
    for (const mark of MARKS) if (typeof out[mark] !== "boolean") delete out[mark];
    spans.push(safe.success ? { ...out, text: rest.text, href: safe.data } : { ...out, text: rest.text });
  }
  return spans;
}
