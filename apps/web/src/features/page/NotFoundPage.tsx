import type { ReactElement } from "react";
import { activeWorkspace, Link, useLocation, workspacePath } from "../../common/routing/index.ts";
import "./StaticPages.css";

/** Shown at a page URL whose id is neither the database, the teamspace home, nor a row. */
export function NotFoundPage(): ReactElement {
  const { pathname } = useLocation();
  const workspace = activeWorkspace(pathname);
  const to = workspace === null ? "/" : workspacePath(workspace);
  return (
    <div className="static-page not-found">
      <div className="page-inner wide">
        <h1 className="static-title">Page not found</h1>
        <p className="muted">This page was deleted or does not exist.</p>
        <Link className="page-link not-found__action" to={to}>
          Go to Home
        </Link>
      </div>
    </div>
  );
}
