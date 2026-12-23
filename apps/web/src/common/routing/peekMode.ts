// How database rows open: side peek, center peek or full page, remembered per database view,
// and the way back from a full page to the peek it came from.
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { navigate, withQuery } from "./router.ts";

export type PeekMode = "side" | "center" | "full";

const MODES_KEY = "tn:v1:peek-mode";
const ORIGIN_KEY = "tn:v1:peek-origin";
const MOBILE = "(max-width: 768px)";

const ModesSchema = z.object({ v: z.literal(1), byView: z.record(z.string(), z.enum(["side", "center", "full"])) });
const OriginSchema = z.object({
  v: z.literal(1),
  rowId: z.string(),
  /** The database (or host page) URL with the row in `?peek`. */
  url: z.string(),
  viewKey: z.string(),
  /** History key of the full-page entry: while it is current, Back leads to where the row was opened. */
  key: z.string(),
});

const listeners = new Set<() => void>();

function readStored<T>(storage: () => Storage, key: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(storage().getItem(key) ?? "null"));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeStored(storage: () => Storage, key: string, value: unknown): void {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the choice lasts only as long as nothing needs it.
  }
}

export function readPeekMode(viewKey: string): PeekMode {
  return readStored(() => window.localStorage, MODES_KEY, ModesSchema)?.byView[viewKey] ?? "side";
}

export function setPeekMode(viewKey: string, mode: PeekMode): void {
  const stored = readStored(() => window.localStorage, MODES_KEY, ModesSchema);
  writeStored(() => window.localStorage, MODES_KEY, { v: 1, byView: { ...stored?.byView, [viewKey]: mode } });
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePeekMode(viewKey: string): PeekMode {
  return useSyncExternalStore(subscribe, () => readPeekMode(viewKey));
}

function historyKey(): string {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null && "key" in state && typeof state.key === "string" ? state.key : "";
}

const here = (): string => `${window.location.pathname}${window.location.search}`;

function originOf(rowId: string): z.infer<typeof OriginSchema> | null {
  const stored = readStored(() => window.sessionStorage, ORIGIN_KEY, OriginSchema);
  return stored?.rowId === rowId ? stored : null;
}

/** The peek "Back to peek" will show for this row ("Full page" ends as a side peek), or null when unknown. */
export function peekReturnMode(rowId: string): "side" | "center" | null {
  const origin = originOf(rowId);
  if (origin === null) return null;
  return readPeekMode(origin.viewKey) === "center" ? "center" : "side";
}

export interface FullPageTarget {
  rowId: string;
  fullPath: string;
  /** Where "Back to peek" returns to. */
  peekUrl: string;
  viewKey: string;
}

/** Opens a row as a full page, remembering the way back. */
export function openRowFullPage({ rowId, fullPath, peekUrl, viewKey }: FullPageTarget): void {
  navigate(fullPath);
  writeStored(() => window.sessionStorage, ORIGIN_KEY, { v: 1, rowId, url: peekUrl, viewKey, key: historyKey() });
}

export interface RowOpening {
  rowId: string;
  fullPath: string;
  viewKey: string;
  /** Set for a database inside a page: the peek needs to be told which database (and view, `viewKey`) the row is in. */
  peekDb?: string;
}

/** A click on a row: a peek, or its page when this view opens rows as full pages. A phone always gets the sheet. */
export function openRow({ rowId, fullPath, viewKey, peekDb }: RowOpening, from: string = here()): void {
  const peekUrl = withQuery(from, { peek: rowId, peekDb, peekView: peekDb === undefined ? undefined : viewKey });
  const mobile = typeof window.matchMedia === "function" && window.matchMedia(MOBILE).matches;
  if (!mobile && readPeekMode(viewKey) === "full") openRowFullPage({ rowId, fullPath, peekUrl, viewKey });
  else navigate(peekUrl);
}

/**
 * Full page back to the peek. When the previous history entry is where the row was opened from, goes Back to it
 * (which restores scroll and view); otherwise navigates to the remembered URL, or `fallback`. The view's stored mode is
 * the user's choice and stays: a "Full page" view still shows this one return as a side peek.
 */
export function backToPeek(rowId: string, fallback: string): void {
  const origin = originOf(rowId);
  if (origin === null || origin.key !== historyKey()) {
    navigate(origin?.url ?? fallback);
    return;
  }
  // A row opened straight as a full page came from a URL without the peek: add it once Back has landed.
  window.addEventListener(
    "popstate",
    () => {
      window.requestAnimationFrame(() => {
        if (here() !== origin.url) navigate(origin.url, { replace: true });
      });
    },
    { once: true },
  );
  window.history.back();
}
