import { z } from "zod";
import { activeWorkspace, navigate, workspacePath } from "../../common/routing/index.ts";

const RETURN_KEY = "tn:v1:settings-return";
/** Written by app/useInAppHistory.ts: in-app history entries behind the current one. Features cannot import app/. */
const NAV_DEPTH_KEY = "tn:v1:nav-depth";

const ReturnSchema = z.object({ v: z.literal(1), href: z.string() });
const NavDepthSchema = z.object({ v: z.literal(1), current: z.number().int().nonnegative() });

type Workspace = { n: string; slug: string };

const SETTINGS_RE = /^\/u\/[^/]+\/w\/[^/]+\/settings(?:\/|$)/;

export function isSettingsRoute(pathname: string): boolean {
  return SETTINGS_RE.test(pathname);
}

function stored<T>(key: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(window.sessionStorage.getItem(key) ?? "null"));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Remembers the last in-app location outside Settings, for this browser tab. */
function remember(href: string): void {
  const pathname = href.split(/[?#]/)[0] ?? "";
  if (activeWorkspace(pathname) === null || isSettingsRoute(pathname)) return;
  try {
    window.sessionStorage.setItem(RETURN_KEY, JSON.stringify({ v: 1, href }));
  } catch {
    // Storage is blocked or full: closing Settings goes to Home.
  }
}

/** The remembered location, only if it belongs to `workspace`. */
function read(workspace: Workspace): string | null {
  const href = stored(RETURN_KEY, ReturnSchema)?.href;
  if (href === undefined) return null;
  const pathname = href.split(/[?#]/)[0] ?? "";
  const at = activeWorkspace(pathname);
  return at !== null && at.n === workspace.n && at.slug === workspace.slug && !isSettingsRoute(pathname) ? href : null;
}

export const settingsReturn = { remember, read };

/** Leaves Settings: back inside the app, else to the remembered location, else to Home. */
export function closeSettings(): void {
  if ((stored(NAV_DEPTH_KEY, NavDepthSchema)?.current ?? 0) > 0) {
    window.history.back();
    return;
  }
  const workspace = activeWorkspace();
  if (workspace === null) return;
  navigate(read(workspace) ?? workspacePath(workspace), { replace: true });
}
