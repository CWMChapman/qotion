import { RASTER_MIMES } from "./sniff.ts";

/** Types a browser may render inline; everything else is `attachment`. */
const INLINE_MIMES: ReadonlySet<string> = RASTER_MIMES;

const UNSAFE_IN_QUOTED = /[^ -~]|["\\%]/g;

/** Drops control characters (C0 and DEL): they have no place in a header value. */
const withoutControls = (name: string): string =>
  [...name].filter((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f).join("");

/** RFC 5987 `filename*` value: UTF-8, percent-encoded, with the characters `encodeURIComponent` leaves alone encoded too. */
function encodeRfc5987(name: string): string {
  return encodeURIComponent(withoutControls(name)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const fallback = withoutControls(name).replace(UNSAFE_IN_QUOTED, "_");
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(name)}`;
}

/**
 * Headers for serving a stored file. Inline only when the *sniffed* type is a raster image; the declared
 * type is never trusted. The CSP sandbox and CORP keep a served file inert even if opened directly.
 */
export function servingHeaders(file: { name: string; sniffedMime: string | null }): Record<string, string> {
  const inline = file.sniffedMime !== null && INLINE_MIMES.has(file.sniffedMime);
  return {
    "Content-Type": inline && file.sniffedMime !== null ? file.sniffedMime : "application/octet-stream",
    "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", file.name),
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  };
}

/** Thumbnails are always our own webp output. */
export function thumbHeaders(file: { name: string }): Record<string, string> {
  return {
    ...servingHeaders({ name: file.name, sniffedMime: "image/webp" }),
    "Content-Disposition": contentDisposition("inline", `${file.name}.webp`),
  };
}
