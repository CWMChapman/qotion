import { FILE_NAME_MAX, FileItem } from "@tn/core/contracts";

/** An entry of a Notion files property as a link item; null when its URL is not a web link. */
export function linkItem({ url, name }: { url: string; name: string }): FileItem | null {
  return FileItem.safeParse({ kind: "link", url, name: (name || url).slice(0, FILE_NAME_MAX) }).data ?? null;
}
