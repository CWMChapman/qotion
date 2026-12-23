import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { activeWorkspace, Link, pagePath, useLocation } from "../../common/routing/index.ts";
import { depthStyle } from "./depthStyle.ts";
import { useDrag } from "./dragContext.tsx";
import { PageMenu } from "./PageMenu.tsx";
import { sidebarActions, sidebarSelectors } from "./store.ts";
import type { TreePage } from "./tree.ts";
import { addUnder, nodeIcon, rowClass } from "./treeRow.tsx";
import { TreeRenameInput, TreeRowActions, TreeToggle } from "./TreeRowParts.tsx";
import { TreeViewRows } from "./TreeViewRows.tsx";
import { useRenameFocus } from "./useRenameFocus.ts";
import { useRowMenuPress } from "./useRowMenuPress.ts";
import type { MoveTarget } from "./types.ts";
import { useSidebar } from "./useStore.ts";
import { useTreeDrop } from "./useTreeDrop.ts";
import "./TreeNode.css";

export interface TreeNodeProps {
  page: TreePage;
  /** The sibling ids of `page`; a drop between two of them computes `afterId` from this list. */
  siblings: readonly PageId[];
  /** Nesting level, which sets the row's indent; a private page at the root is 0. */
  depth?: number;
  onNavigate: () => void;
  onMove: (pageId: PageId, target: MoveTarget) => void;
}

type NodeCallbacks = Pick<TreeNodeProps, "onNavigate" | "onMove">;

function TreeNodeChildren({
  page,
  childIds,
  isDatabase,
  parentDepth,
  callbacks,
}: {
  page: TreePage;
  childIds: readonly PageId[];
  isDatabase: boolean;
  parentDepth: number | undefined;
  callbacks: NodeCallbacks;
}): ReactElement {
  const depth = (parentDepth ?? 0) + 1;
  const { pathname } = useLocation();
  const pages = useSidebar((state) => state.pages);
  const views = useSidebar((state) => state.viewsByPage?.[page.id]);

  useEffect(() => {
    if (isDatabase && views === undefined) void sidebarActions.loadCollectionViews(page.id);
  }, [isDatabase, views, page.id]);

  return (
    <div className="sb-children">
      {isDatabase && (
        <TreeViewRows depth={depth} views={views} workspace={activeWorkspace(pathname)} pageId={page.id} onNavigate={callbacks.onNavigate} />
      )}
      {childIds.map((id) => {
        const child = pages[id];
        if (child === undefined) return null;
        return <TreeNode key={id} page={child} siblings={childIds} depth={depth} {...callbacks} />;
      })}
    </div>
  );
}

/** One tree row: expand/collapse, inline rename, hover actions (`…` / `+`), context menu, and drag. */
export function TreeNode({ page, siblings, depth, onNavigate, onMove }: TreeNodeProps): ReactElement {
  const { pathname } = useLocation();
  const drag = useDrag();
  const open = useSidebar((state) => state.expanded[page.id] === true);
  const [renaming, setRenaming] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const press = useRowMenuPress(rowRef, () => setMenuAnchor(rowRef.current), renaming);
  const children = useSidebar((state) =>
    sidebarSelectors.childrenOf(state, { parentType: "page", parentPageId: page.id, teamId: page.teamId }),
  );
  const isDatabase = useSidebar((state) => state.databaseIds?.[page.id] === true);
  // Inline databases only borrow the table icon; they do not behave as databases in the tree.
  const tableIcon = useSidebar((state) => state.databaseIds?.[page.id] === true || state.inlineDatabaseIds?.[page.id] === true);
  const hasViews = useSidebar((state) => (state.viewsByPage?.[page.id]?.length ?? 0) > 0);
  const workspace = activeWorkspace(pathname);
  const href = workspace === null ? "/" : pagePath(workspace, page.id);
  const hasChildren = isDatabase || children.length > 0;
  const label = page.title === "" ? "Untitled" : page.title;
  // An open database hands its highlight to one of its view rows.
  const active = pathname === href && !(open && isDatabase && hasViews);

  useEffect(() => {
    if (active) rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const drop = useTreeDrop({ page, siblings, childIds: children, onMove });
  const focusRowAfterRename = useRenameFocus(rowRef, renaming);

  return (
    <>
      <div
        ref={rowRef}
        className={rowClass(active, drop.zone)}
        style={depthStyle(depth)}
        aria-current={active ? "page" : undefined}
        draggable={press.draggable}
        data-page-id={page.id}
        onContextMenu={press.onContextMenu}
        onDragStart={(event) => {
          event.dataTransfer?.setData("text/plain", page.id);
          drag.setDragging(page.id);
        }}
        onDragEnd={() => drag.setDragging(null)}
        onDragOver={drop.onDragOver}
        onDragLeave={drop.onDragLeave}
        onDrop={drop.onDrop}
      >
        <TreeToggle title={page.title} shown={hasChildren} open={open} onToggle={() => sidebarActions.setExpanded(page.id, !open)} />
        {renaming ? (
          <TreeRenameInput
            title={page.title}
            onKeyExit={focusRowAfterRename}
            onCancel={() => setRenaming(false)}
            onCommit={(value) => {
              setRenaming(false);
              const title = value.trim();
              if (title !== page.title) void sidebarActions.rename(page.id, title);
            }}
          />
        ) : (
          <>
            <Link className="sb-link" to={href} onClick={onNavigate}>
              <span className="sb-emoji">{nodeIcon(page, tableIcon)}</span>
              <span className="sb-text" onDoubleClick={(e) => { e.preventDefault(); setRenaming(true); }}>
                {label}
              </span>
            </Link>
            <TreeRowActions
              label={label}
              isDatabase={isDatabase}
              menuOpen={menuAnchor !== null}
              current={pathname === href}
              onToggleMenu={(el) => setMenuAnchor((cur) => (cur === null ? el : null))}
              onAddSubpage={() => addUnder({ page, childIds: children, isDatabase, workspace })}
            />
          </>
        )}
      </div>
      <PageMenu
        pageId={page.id}
        href={href}
        workspace={workspace}
        anchor={menuAnchor}
        onClose={() => setMenuAnchor(null)}
        onRename={() => setRenaming(true)}
      />
      {open && hasChildren && (
        <TreeNodeChildren page={page} childIds={children} isDatabase={isDatabase} parentDepth={depth} callbacks={{ onNavigate, onMove }} />
      )}
    </>
  );
}
