import { FileId, FileStatus, PageId, type FileMeta } from "@tn/core/contracts";
import type { Readable } from "node:stream";
import type { FileRow } from "./repo.ts";

/** A row as the API shows it. A `deleted` row has no API form (it throws): callers treat it as absent first. */
export function toMeta(row: FileRow): FileMeta {
  const id = FileId.parse(row.id);
  return {
    id,
    pageId: PageId.parse(row.pageId),
    name: row.name,
    mime: row.mime,
    size: row.size,
    status: FileStatus.parse(row.status),
    url: `/api/v1/files/${id}`,
  };
}

/** What a download resolves to; `routes.ts` turns it into a reply. */
export type FileDownload =
  | { kind: "stream"; stream: Readable; size: number; headers: Record<string, string> }
  | { kind: "redirect"; url: string };
