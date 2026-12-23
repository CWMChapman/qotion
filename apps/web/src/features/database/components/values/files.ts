import type { FileItem } from "@tn/core/contracts";

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif)(\?|#|$)/i;

/** The address a thumbnail of the item loads from; null when it is not a picture we can show. */
export function imageSrc(item: FileItem): string | null {
  if (item.kind === "link") return /^https:/i.test(item.url) && IMAGE_NAME.test(item.url) ? item.url : null;
  const image = item.mime === undefined ? IMAGE_NAME.test(item.name) : item.mime.startsWith("image/") && item.mime !== "image/svg+xml";
  return image ? fileHref(item) : null;
}

export function fileHref(item: FileItem): string {
  return item.kind === "link" ? item.url : `/api/v1/files/${item.fileId}`;
}

export const itemKey = (item: FileItem): string => (item.kind === "link" ? item.url : item.fileId);
