// Workspace URL builders (active-workspace substitution included).
import { withQuery } from "./router.ts";

export const FIXTURE_WORKSPACE = { n: "0", slug: "fixtures" } as const;

const WORKSPACE_PATH_RE = /^\/u\/([^/]+)\/w\/([^/]+)(?:\/|$)/;

/** Extracts `{ n, slug }` from a `/u/:n/w/:slug...` pathname, or `null` outside a workspace route. */
export function activeWorkspace(
  pathname: string = typeof window !== "undefined" ? window.location.pathname : "",
): { n: string; slug: string } | null {
  const match = WORKSPACE_PATH_RE.exec(pathname);
  if (match === null || match[1] === undefined || match[2] === undefined) return null;
  return { n: match[1], slug: match[2] };
}

export function workspacePath(workspace: { n: string; slug: string }, rest?: string): string {
  const resolved = activeWorkspace() ?? workspace;
  const base = `/u/${resolved.n}/w/${resolved.slug}`;
  if (rest === undefined || rest === "") return base;
  return `${base}/${rest.replace(/^\//, "")}`;
}

export function pagePath(
  workspace: { n: string; slug: string },
  pageId: string,
  query?: { v?: string; peek?: string },
): string {
  return withQuery(workspacePath(workspace, `p/${pageId}`), { v: query?.v, peek: query?.peek });
}
