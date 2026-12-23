import { fileTypeFromBuffer } from "file-type";

/** Raster types that go through sharp (metadata strip + thumbnail). SVG and everything else never do. */
export const RASTER_MIMES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp", "image/avif", "image/gif"]);

/** Bytes the content sniffer needs from the start of a file. */
export const SNIFF_BYTES = 4100;

export const isRaster = (mime: string | null): boolean => mime !== null && RASTER_MIMES.has(mime);

/** The type the bytes say they are (magic bytes), or null when they match no known binary format. */
export async function sniffMime(head: Buffer): Promise<string | null> {
  const found = await fileTypeFromBuffer(head);
  return found?.mime ?? null;
}

/** SVG is an image the sniffer cannot confirm; it is stored as-is and only ever served as an attachment. */
const SVG_MIME = "image/svg+xml";

/**
 * A declared image whose bytes are not an image is a mismatch (a text or HTML payload dressed as a picture).
 * Declared SVG is allowed: it has no magic bytes and is never rendered inline.
 */
export function isTypeMismatch(declared: string, sniffed: string | null): boolean {
  const declaredMime = declared.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!declaredMime.startsWith("image/") || declaredMime === SVG_MIME) return false;
  return sniffed === null || !sniffed.startsWith("image/");
}
