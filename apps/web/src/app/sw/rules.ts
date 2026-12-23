export type SwStrategy = "bypass" | "relay" | "navigation" | "static-immutable" | "static";

export interface ClassifyRequest {
  readonly url: URL;
  readonly method: string;
  readonly mode: string;
  readonly origin: string;
  /** The request must outlive the page that sent it (`fetch` with `keepalive`). */
  readonly keepalive?: boolean;
}

const BYPASS_PREFIXES = [
  "/api",
  "/collab",
  "/ws",
  "/mcp",
  "/oauth2",
  "/.well-known",
  // Files to save (the Claude Desktop extension): never answered with the cached app shell.
  "/downloads",
] as const;

const STATIC_PREFIXES = [
  "/src/",
  "/@vite/",
  "/@id/",
  "/@fs/",
  "/node_modules/",
  "/favicon",
  "/fonts/",
] as const;

const FONT_EXTENSIONS = [".woff2", ".woff", ".ttf", ".otf"] as const;

function matchesSegmentPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isBypassPath(pathname: string): boolean {
  if (pathname === "/sw.js") return true;
  return BYPASS_PREFIXES.some((prefix) => matchesSegmentPrefix(pathname, prefix));
}

function isStaticPath(pathname: string): boolean {
  if (STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true;
  return FONT_EXTENSIONS.some((ext) => pathname.endsWith(ext));
}

/**
 * Classifies a fetch request into a service worker strategy: the bypass and cache rules, plus
 * "relay", which that decision does not cover. A same-origin keepalive write is sent by the worker itself (never
 * cached), because it is lost if left to a page that is unloading; do not turn it back into "bypass".
 */
export function classify(req: ClassifyRequest): SwStrategy {
  // A write sent while the page unloads is lost if the worker leaves it to the page: the worker sends it itself.
  if (req.method !== "GET" && req.keepalive === true && req.url.origin === req.origin) {
    return "relay";
  }
  if (req.method !== "GET" || req.url.origin !== req.origin) {
    return "bypass";
  }
  if (isBypassPath(req.url.pathname)) {
    return "bypass";
  }
  if (req.mode === "navigate") {
    return "navigation";
  }
  if (req.url.pathname.startsWith("/assets/")) {
    return "static-immutable";
  }
  if (isStaticPath(req.url.pathname)) {
    return "static";
  }
  return "bypass";
}

/** Returns true only for same-origin 2xx responses safe to store in the shell cache. */
export function isCacheableResponse(response: { readonly ok: boolean; readonly type: string }): boolean {
  return response.ok && response.type === "basic";
}

/** Returns the versioned CacheStorage name for a given build id. */
export function cacheName(buildId: string): string {
  return `tn-shell-${buildId}`;
}
