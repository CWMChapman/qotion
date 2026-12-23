import { z } from "zod";
import { FileId } from "../ids.ts";

// page_docs.preview JSONB, v1: the first lines (or first image) of a page body, derived for board cards.

export const ROW_PREVIEW_MAX_BYTES = 1024;
export const ROW_PREVIEW_MAX_LINES = 8;
export const ROW_PREVIEW_TEXT_MAX = 120;

const LineType = z.enum(["text", "todo", "bullet", "heading"]);
const Kind = z.enum(["text", "image", "empty"]);
const Text = z.string().max(ROW_PREVIEW_TEXT_MAX);

const ASCII_MAX = 0x7f;
const TWO_BYTE_MAX = 0x7ff;

/** UTF-8 size of the JSON; surrogate halves over-count (core has no TextEncoder). */
function jsonBytes(value: unknown): number {
  const text = JSON.stringify(value);
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    bytes += unit <= ASCII_MAX ? 1 : unit <= TWO_BYTE_MAX ? 2 : 3;
  }
  return bytes;
}

const RowPreviewLine = z.object({ type: LineType, text: Text, checked: z.boolean().optional() });

export const RowPreview = z
  .object({
    v: z.literal(1),
    kind: Kind,
    lines: z.array(RowPreviewLine).max(ROW_PREVIEW_MAX_LINES).optional(),
    fileId: FileId.optional(),
  })
  .refine((preview) => jsonBytes(preview) <= ROW_PREVIEW_MAX_BYTES, { message: "preview is over 1 KB" })
  .meta({ id: "RowPreviewV1", description: "Page content preview of a row (stored JSONB, v1, at most 1 KB)" });
export type RowPreview = z.infer<typeof RowPreview>;

const RowPreviewRead = z.looseObject({
  v: z.literal(1),
  kind: Kind,
  lines: z.array(z.looseObject({ ...RowPreviewLine.shape, type: LineType.catch("text") })).optional(),
  fileId: FileId.optional(),
});

/** Tolerant reader: an unparseable value reads as null (the card then shows its title only). */
export function parseRowPreview(raw: unknown): RowPreview | null {
  const result = RowPreviewRead.safeParse(raw);
  return result.success ? result.data : null;
}
