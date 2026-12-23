import type { ReactElement } from "react";
import { activeWorkspace, Link, useLocation, workspacePath } from "../common/routing/index.ts";
import "../features/page/StaticPages.css";

/** Fallback view for unmatched URLs. */
export function NotFound(): ReactElement {
  const { pathname } = useLocation();
  const workspace = activeWorkspace(pathname);
  const to = workspace === null ? "/" : workspacePath(workspace);
  return (
    <div className="page-pad not-found">
      <h1>Page not found</h1>
      <p className="muted">The requested route does not exist.</p>
      <Link to={to} className="link-btn not-found__action">
        Go to workspace
      </Link>
    </div>
  );
}
