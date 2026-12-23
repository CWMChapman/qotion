import { z } from "zod";
import { FileId } from "../ids.ts";
import { SafeUrl } from "./url.ts";

// Value of a `files` property (stored in the row's properties): uploaded files and links, in display order.
// Additive with the new property type: no other stored value changes meaning.

export const MAX_FILES_PER_VALUE = 50;
export const FILE_NAME_MAX = 255;

const Name = z.string().min(1).max(FILE_NAME_MAX);
const WebUrl = SafeUrl.refine((url) => /^https?:/i.test(url), { message: "URL scheme must be http: or https:" });

export const FileItem = z
  .discriminatedUnion("kind", [
    // `mime` is a display hint (thumbnail or file icon); the server serves the sniffed type whatever it says.
    z.object({ kind: z.literal("file"), fileId: FileId, name: Name, mime: z.string().max(200).optional() }),
    z.object({ kind: z.literal("link"), url: WebUrl, name: Name }),
  ])
  .meta({ id: "FileItem", description: "One entry of a files property: an uploaded file or a link" });
export type FileItem = z.infer<typeof FileItem>;

export const FilesValue = z.array(FileItem).max(MAX_FILES_PER_VALUE).meta({ id: "FilesValue", description: "Value of a files property" });
export type FilesValue = z.infer<typeof FilesValue>;

/** Tolerant reader: keeps every readable item. Null when it is not a list at all. */
export function parseFilesValue(raw: unknown): FilesValue | null {
  if (!Array.isArray(raw)) return null;
  const items: unknown[] = raw;
  return items.flatMap((item) => {
    const parsed = FileItem.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}
