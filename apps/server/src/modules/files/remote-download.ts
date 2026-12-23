import { AppError } from "../../errors.ts";
import { FetchError, type Fetch, type FetchErrorCode, type FetchResponse } from "../../infra/fetch/port.ts";
import type { FileIngestDeps } from "./ingest.ts";

// Shared machinery for downloads an agent names by URL: the SSRF-guarded `Fetch` does the network checks (https,
// port 443, no private/loopback/link-local/CGNAT addresses, re-checked on every redirect); this file adds a
// server-wide download limit, the size cap and the failure wording.

export const REMOTE_IMAGE_TIMEOUT_MS = 15_000;
export const REMOTE_FILE_TIMEOUT_MS = 60_000;
export const REMOTE_DOWNLOAD_MAX_REDIRECTS = 3;
/** Downloads in flight per server, across every caller: each holds up to the upload limit in memory. */
export const REMOTE_DOWNLOAD_CONCURRENCY = 4;
export const MAX_NAME_LENGTH = 255;

export type RemoteDownloadDeps = FileIngestDeps & {
  fetch: Fetch;
  /** Gets the detailed reason a fetch failed; callers only see a generic one, so the answer is no probe of internal hosts. */
  log?: { warn(obj: unknown, msg: string): void };
};

export type Slot = <T>(task: () => Promise<T>) => Promise<T>;

/** Runs at most `max` tasks at once; the rest wait in order. */
export function createSlots(max: number): Slot {
  let busy = 0;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (busy >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else busy += 1;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next === undefined) busy -= 1;
      else next();
    }
  };
}

export function lastSegment(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").filter((part) => part !== "").at(-1) ?? "");
  } catch {
    return "";
  }
}

/** The last path segment without control characters, or `fallback` when there is none. */
export function remoteFileName(url: string, fallback: string): string {
  const name = [...lastSegment(url)].filter((ch) => ch >= " " && ch !== "\u007f").join("").trim();
  return (name === "" ? fallback : name).slice(0, MAX_NAME_LENGTH);
}

export type FetchGuardOpts = {
  url: string;
  accept: string;
  timeoutMs: number;
  /** Log line noun: "remote image" or "remote file". */
  what: string;
  /** What a blocked, unreachable or timed-out host reads as. */
  notDownloaded: string;
  /** What a body over the upload limit reads as. */
  tooLarge: string;
};

/** A guarded GET; `FetchError`s become `AppError`s with a wording the caller may show. */
export async function fetchGuarded(deps: RemoteDownloadDeps, opts: FetchGuardOpts): Promise<FetchResponse> {
  try {
    return await deps.fetch.request({
      method: "GET",
      url: opts.url,
      headers: { accept: opts.accept },
      maxBytes: deps.env.filesMaxBytes,
      timeoutMs: opts.timeoutMs,
      maxRedirects: REMOTE_DOWNLOAD_MAX_REDIRECTS,
    });
  } catch (err) {
    if (!(err instanceof FetchError)) throw err;
    deps.log?.warn({ code: err.code, reason: err.message, host: URL.parse(opts.url)?.host }, `${opts.what} not downloaded`);
    const reasons: Readonly<Record<FetchErrorCode, string>> = {
      FETCH_BLOCKED: opts.notDownloaded,
      FETCH_REDIRECT: "too many redirects",
      FETCH_TOO_LARGE: opts.tooLarge,
      FETCH_TIMEOUT: opts.notDownloaded,
      FETCH_FAILED: opts.notDownloaded,
    };
    throw new AppError(err.code === "FETCH_TOO_LARGE" ? "FILE_TOO_LARGE" : "VALIDATION_FAILED", reasons[err.code]);
  }
}
