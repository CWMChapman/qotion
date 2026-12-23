import type { PageId } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { op, type Op } from "../workspaces/index.ts";
import { OCTET_STREAM } from "./deps.ts";
import { createFileIngest, originPageFacts, type IngestFileResult } from "./ingest.ts";
import {
  fetchGuarded,
  remoteFileName,
  REMOTE_FILE_TIMEOUT_MS,
  MAX_NAME_LENGTH,
  type RemoteDownloadDeps,
  type Slot,
} from "./remote-download.ts";
import { SNIFF_BYTES, sniffMime } from "./sniff.ts";

// An attachment an agent names by URL (`<file|pdf|video|audio source="https://...">name</file>`), downloaded by the
// server and stored like an upload (ADR 0014). Only the declared or sniffed HTML type is refused: everything else
// is served as an attachment by `disposition.ts`.

export const NOT_DOWNLOADED_FILE = "the file could not be downloaded";

export type RemoteFileDeps = RemoteDownloadDeps;
export type StoreRemoteFileInput = { originPageId: PageId; url: string; name?: string };

export type RemoteFileStore = {
  /** Throws AppError: NOT_FOUND / FORBIDDEN before any fetch; VALIDATION_FAILED, FILE_TOO_LARGE or FILE_TYPE_MISMATCH after. */
  store: Op<StoreRemoteFileInput, IngestFileResult>;
};

const HTML_MIMES: ReadonlySet<string> = new Set(["text/html", "application/xhtml+xml"]);

function declaredMime(header: string | undefined): string {
  return header?.split(";")[0]?.trim().toLowerCase() ?? "";
}

function isWebPage(declared: string, sniffed: string | null): boolean {
  return HTML_MIMES.has(declared) || (sniffed !== null && HTML_MIMES.has(sniffed));
}

async function download(deps: RemoteFileDeps, url: string): Promise<{ mime: string; bytes: Uint8Array }> {
  const res = await fetchGuarded(deps, {
    url,
    accept: "*/*",
    timeoutMs: REMOTE_FILE_TIMEOUT_MS,
    what: "remote file",
    notDownloaded: NOT_DOWNLOADED_FILE,
    tooLarge: "the file is larger than the upload limit",
  });
  if (res.status < 200 || res.status >= 300) throw new AppError("VALIDATION_FAILED", `the host answered ${res.status}`);
  const sniffed = await sniffMime(Buffer.from(res.body.subarray(0, SNIFF_BYTES)));
  if (isWebPage(declaredMime(res.headers["content-type"]), sniffed)) {
    throw new AppError("FILE_TYPE_MISMATCH", "the URL is a web page, not a file");
  }
  return { mime: sniffed ?? OCTET_STREAM, bytes: res.body };
}

/** The tag text, else the URL's last segment, else `file`; always within the ingest name limit. */
function nameFor(input: StoreRemoteFileInput): string {
  const given = (input.name ?? "").trim();
  return (given === "" ? remoteFileName(input.url, "file") : given).slice(0, MAX_NAME_LENGTH);
}

export function createFileStore(deps: RemoteFileDeps, files: ReturnType<typeof createFileIngest>, slot: Slot): RemoteFileStore {
  return {
    // The slot is held until the bytes are stored, so at most REMOTE_DOWNLOAD_CONCURRENCY downloads sit in memory.
    store: op("page.update", originPageFacts<StoreRemoteFileInput>(deps), (ctx, input) =>
      slot(async () => {
        const file = await download(deps, input.url);
        return files.ingest(ctx, {
          originPageId: input.originPageId,
          name: nameFor(input),
          contentType: file.mime,
          bytes: file.bytes,
        });
      }),
    ),
  };
}
