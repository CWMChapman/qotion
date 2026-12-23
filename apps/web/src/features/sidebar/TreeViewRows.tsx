import { useRef, useState } from "react";
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { Link, navigate, pagePath, useLocation } from "../../common/routing/index.ts";
import { IconMore, ViewIcon } from "../../common/ui/index.ts";
import { depthStyle } from "./depthStyle.ts";
import { TreeRenameInput } from "./TreeRowParts.tsx";
import { useRowMenuPress } from "./useRowMenuPress.ts";
import type { SidebarViewRef } from "./types.ts";
import { renameView } from "./viewActions.ts";
import { ViewMenu } from "./ViewMenu.tsx";

interface ViewRowProps {
  view: SidebarViewRef;
  pageId: PageId;
  workspace: { n: string; slug: string } | null;
  active: boolean;
  isOnly: boolean;
  depth: number;
  onNavigate: () => void;
}

function ViewRow({ view, pageId, workspace, active, isOnly, depth, onNavigate }: ViewRowProps): ReactElement {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const press = useRowMenuPress(rowRef, () => setMenuAnchor(rowRef.current), renaming);
  const href = workspace === null ? "/" : pagePath(workspace, pageId, { v: view.id });
  const rowClass = active ? "sb-item sb-page sb-row sb-view active" : "sb-item sb-page sb-row sb-view";
  return (
    <>
      <div
        ref={rowRef}
        className={rowClass}
        style={depthStyle(depth)}
        data-view-id={view.id}
        aria-current={active ? "page" : undefined}
        onContextMenu={press.onContextMenu}
      >
        <span className="sb-toggle sb-view-spacer" aria-hidden />
        {renaming ? (
          <TreeRenameInput
            title={view.name}
            label="Rename view"
            onCancel={() => setRenaming(false)}
            onCommit={(value) => {
              setRenaming(false);
              const name = value.trim();
              if (name !== "" && name !== view.name) void renameView(pageId, view.id, name);
            }}
          />
        ) : (
          <Link className="sb-link" to={href} onClick={onNavigate}>
            <span className="sb-emoji">
              <ViewIcon type={view.type} size={15} />
            </span>
            <span className="sb-text">{view.name}</span>
          </Link>
        )}
        {press.mobile && !renaming && (
          <div className="sb-row-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label={`View actions for ${view.name}`}
              onClick={(event) => setMenuAnchor(event.currentTarget)}
            >
              <IconMore size={14} />
            </button>
          </div>
        )}
      </div>
      <ViewMenu
        anchor={menuAnchor}
        pageId={pageId}
        viewId={view.id}
        href={href}
        canDelete={!isOnly}
        onClose={() => setMenuAnchor(null)}
        onRename={() => setRenaming(true)}
        onOpen={(path) => {
          navigate(path);
          onNavigate();
        }}
      />
    </>
  );
}

/** The view rows under a database page; with no `?v` the first view is the open one. */
export function TreeViewRows(opts: {
  views: readonly SidebarViewRef[] | undefined;
  workspace: { n: string; slug: string } | null;
  pageId: PageId;
  depth: number;
  onNavigate: () => void;
}): ReactElement | null {
  const { pathname, search } = useLocation();
  const views = opts.views ?? [];
  const onPage = opts.workspace !== null && pathname === pagePath(opts.workspace, opts.pageId);
  const activeId = onPage ? (new URLSearchParams(search).get("v") ?? views[0]?.id) : undefined;
  return (
    <>
      {views.map((view) => (
        <ViewRow
          key={view.id}
          view={view}
          pageId={opts.pageId}
          workspace={opts.workspace}
          active={view.id === activeId}
          isOnly={views.length === 1}
          depth={opts.depth}
          onNavigate={opts.onNavigate}
        />
      ))}
    </>
  );
}
