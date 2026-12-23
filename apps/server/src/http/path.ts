import type { FastifyRequest } from "fastify";

const MAX_DECODE_PASSES = 4;

/**
 * The request path (no query), percent-decoded to a fixed point and lower-cased.
 *
 * Why: the router percent-decodes the path before it matches a route, so `/%61pi/x` reaches the
 * `/api/x` handler while `req.url` still reads `/%61pi/x`. Every "is this /api?" guard must
 * therefore classify the decoded form (fail closed: a double-encoded path is decoded again, so it
 * is never treated as *less* sensitive than what the router would see). A malformed escape is
 * left as-is for that pass (the router answers 400 for it before any handler runs).
 */
export function canonicalPath(url: string | undefined): string {
  if (url === undefined) return "";
  const q = url.indexOf("?");
  let path = q === -1 ? url : url.slice(0, q);
  for (let i = 0; i < MAX_DECODE_PASSES; i += 1) {
    let next: string;
    try {
      next = decodeURIComponent(path);
    } catch {
      break;
    }
    if (next === path) break;
    path = next;
  }
  return path.toLowerCase();
}

export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

export function isDocsPath(pathname: string): boolean {
  return pathname === "/api/docs" || pathname.startsWith("/api/docs/");
}

export function isWellKnownPath(pathname: string): boolean {
  return pathname === "/.well-known" || pathname.startsWith("/.well-known/");
}

/**
 * Every path form a guard must consider for a request: the canonical decoded URL path and the
 * matched route pattern (when a route matched). A request is `/api/**` if either says so.
 */
export function requestPaths(req: Pick<FastifyRequest, "url" | "routeOptions">): string[] {
  const paths = [canonicalPath(req.url)];
  const pattern = req.routeOptions?.url;
  if (typeof pattern === "string") paths.push(pattern.toLowerCase());
  return paths;
}

export function isApiRequest(req: Pick<FastifyRequest, "url" | "routeOptions">): boolean {
  return requestPaths(req).some(isApiPath);
}

export function isDocsRequest(req: Pick<FastifyRequest, "url" | "routeOptions">): boolean {
  return requestPaths(req).some(isDocsPath);
}
