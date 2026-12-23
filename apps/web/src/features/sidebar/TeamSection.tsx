import { useState } from "react";
import type { DragEvent, MouseEvent, ReactElement } from "react";
import type { PageId, TeamRef } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { activeWorkspace, navigate, pagePath, useLocation } from "../../common/routing/index.ts";
import { initialOf } from "../../common/text/initial.ts";
import { IconChevronDown, IconChevronRight, IconPlus } from "../../common/ui/index.ts";
import { readSectionCollapsed, writeSectionCollapsed } from "./cache.ts";
import { depthStyle } from "./depthStyle.ts";
import { useDrag } from "./dragContext.tsx";
import { sidebarActions, sidebarSelectors } from "./store.ts";
import { TreeNode } from "./TreeNode.tsx";
import { TeamMenu } from "./TeamMenu.tsx";
import { teamRootTarget } from "./tree.ts";
import type { MoveTarget } from "./types.ts";
import { useCooldown } from "./useCooldown.ts";
import { useSidebar } from "./useStore.ts";
import "./TeamSection.css";

export interface TeamSectionProps {
  team: TeamRef;
  onNavigate: () => void;
  onMove: (pageId: PageId, target: MoveTarget) => void;
}

/** A team row with its page tree; "+" appends a new page at the team root and opens it. */
export function TeamSection({ team, onNavigate, onMove }: TeamSectionProps): ReactElement {
  const { pathname } = useLocation();
  const scope = useSidebar((state) => state.scope ?? null);
  const [open, setOpenState] = useState(() => scope === null || !readSectionCollapsed(scope, team.id));
  const [dropOver, setDropOver] = useState(false);
  const [contextAnchor, setContextAnchor] = useState<HTMLElement | null>(null);
  const setOpen = (next: boolean): void => {
    setOpenState(next);
    if (scope !== null) writeSectionCollapsed(scope, team.id, !next);
  };
  const drag = useDrag();
  const children = useSidebar((state) =>
    sidebarSelectors.childrenOf(state, { parentType: "team", parentPageId: null, teamId: team.id }),
  );
  const pages = useSidebar((state) => state.pages);

  const cooldown = useCooldown();
  const mobile = useIsMobile();
  const personal = team.kind === "personal";
  const depth = personal ? 0 : 1;
  const toggleLabel = open ? `Collapse ${team.name}` : `Expand ${team.name}`;

  const createPage = (): void => {
    setOpen(true);
    const workspace = activeWorkspace(pathname);
    void sidebarActions
      .create({ teamId: team.id, parentPageId: null, afterId: children.at(-1) ?? null })
      .then((pageId) => {
        if (pageId !== null && workspace !== null) navigate(pagePath(workspace, pageId));
      });
  };

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDropOver(false);
    const dragging = drag.draggingId;
    if (dragging === null) return;
    drag.setDragging(null);
    onMove(dragging, teamRootTarget(team.id, children));
  };

  /** On a phone the whole header row toggles; its own buttons and portaled menus do not count. */
  const onHeaderClick = (event: MouseEvent<HTMLDivElement>): void => {
    const { target } = event;
    if (target instanceof Element && event.currentTarget.contains(target) && target.closest("button") === null) setOpen(!open);
  };

  const rowClass = [
    "sb-item sb-team",
    personal ? "sb-team--label" : "",
    dropOver && drag.draggingId !== null ? "sb-team--drop" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="sb-team-section">
      <div
        className={rowClass}
        onClick={mobile ? onHeaderClick : undefined}
        onDragOver={(event) => {
          event.preventDefault();
          if (drag.draggingId !== null) setDropOver(true);
        }}
        onDragLeave={(event) => {
          const to = event.relatedTarget;
          if (!(to instanceof Node) || !event.currentTarget.contains(to)) setDropOver(false);
        }}
        onDrop={onDrop}
        onContextMenu={
          personal
            ? undefined
            : (event) => {
                event.preventDefault();
                setContextAnchor(event.currentTarget);
              }
        }
      >
        {personal ? (
          <button type="button" className="sb-text sb-team__label" aria-expanded={open} aria-label={toggleLabel} onClick={() => setOpen(!open)}>
            {team.name}
          </button>
        ) : (
          <>
            <button type="button" className="sb-toggle clickable" aria-expanded={open} aria-label={toggleLabel} onClick={() => setOpen(!open)}>
              {open ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
            </button>
            <span className="team-icon">{initialOf(team.name, "#")}</span>
            <span className="sb-text">{team.name}</span>
            <TeamMenu team={team} anchor={contextAnchor} onAnchorClose={() => setContextAnchor(null)} />
          </>
        )}
        <button
          type="button"
          className="icon-btn sb-new-page"
          title={`New page in ${team.name}`}
          aria-label={`New page in ${team.name}`}
          disabled={cooldown.busy}
          onClick={() => cooldown.run(createPage)}
        >
          <IconPlus size={14} />
        </button>
      </div>
      {open && (
        <div className="sb-children">
          {children.map((id) => {
            const page = pages[id];
            if (page === undefined) return null;
            return <TreeNode key={id} page={page} siblings={children} depth={depth} onNavigate={onNavigate} onMove={onMove} />;
          })}
          {children.length === 0 && <div className="sb-empty" style={depthStyle(depth)}>
              No pages inside
            </div>}
        </div>
      )}
    </div>
  );
}
