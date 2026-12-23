import { useCallback, useEffect, useMemo } from "react";
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { IconDoubleLeft, IconPlus, useAnchor } from "../../common/ui/index.ts";
import { useAccount } from "../account/index.ts";
import { CreateTeamPopover } from "./CreateTeamPopover.tsx";
import { DragProvider } from "./dragContext.tsx";
import { FavoritesSection } from "./FavoritesSection.tsx";
import { NewPageButton } from "./NewPageButton.tsx";
import { SidebarHeader } from "./SidebarHeader.tsx";
import { SidebarTop } from "./SidebarTop.tsx";
import { sidebarActions, type SidebarContext } from "./store.ts";
import { TeamSection } from "./TeamSection.tsx";
import type { MoveTarget } from "./types.ts";
import { useRevealActive } from "./useRevealActive.ts";
import { useSidebar } from "./useStore.ts";
import { useUndoShortcut } from "./useUndoShortcut.ts";
import "./Sidebar.css";
import "./SidebarStatus.css";

interface SidebarProps {
  onSearch: () => void;
  onCollapse: () => void;
  onNavigate: () => void;
  onNewPage: () => void;
}

/** Teams and their page trees from `/api/v1`, live via `/ws`; links follow the active workspace URL. */
export function Sidebar({ onSearch, onCollapse, onNavigate, onNewPage }: SidebarProps): ReactElement {
  const account = useAccount();
  const ctx = useMemo<SidebarContext>(
    () => ({
      account: account.accountIndex,
      userId: account.userId,
      workspaceId: account.workspace.id,
    }),
    [account.accountIndex, account.userId, account.workspace.id],
  );

  useEffect(() => {
    void sidebarActions.setContext(ctx);
    return () => {
      void sidebarActions.setContext(null);
    };
  }, [ctx]);

  const teams = useSidebar((state) => state.teams);
  // The personal team renders as its own "Private" section above Teamspaces, never in the team list.
  const personalTeam = teams.find((team) => team.kind === "personal") ?? null;
  const teamspaces = teams.filter((team) => team.kind !== "personal");
  const error = useSidebar((state) => state.error);
  // Until the tree is in, a Teamspaces header alone would look like the whole sidebar (settings-fluid-08).
  const loaded = useSidebar((state) => state.loaded);
  const teamMenu = useAnchor();
  const onMove = useCallback((pageId: PageId, target: MoveTarget) => {
    void sidebarActions.move(pageId, target);
  }, []);

  useUndoShortcut(ctx);
  useRevealActive();

  return (
    <nav className="sidebar" aria-label="Sidebar">
      <div className="sb-top">
        <SidebarHeader />
        <button
          type="button"
          className="icon-btn sb-collapse"
          aria-label="Close sidebar"
          title={"Close sidebar ⌘\\"}
          onClick={onCollapse}
        >
          <IconDoubleLeft size={16} />
        </button>
        <NewPageButton onNewPage={onNewPage} />
      </div>

      <SidebarTop placement="top" onSearch={onSearch} onNavigate={onNavigate} />

      <DragProvider>
        <div className="sb-scroll">
          <FavoritesSection onNavigate={onNavigate} />
          {personalTeam !== null && (
            <div className="sb-private-section" data-testid="private-section">
              <TeamSection team={personalTeam} onNavigate={onNavigate} onMove={onMove} />
            </div>
          )}
          {error !== null && (
            <div className="sb-error" role="alert">
              <span className="sb-text">{error}</span>
              <button type="button" className="sb-retry" onClick={() => void sidebarActions.load()}>
                Retry
              </button>
            </div>
          )}
          {!loaded && error === null && (
            <div className="sb-skeleton" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          )}
          {loaded && (
            <>
              <div className="sb-label sb-teamspaces-header">
                <span className="sb-text">Teamspaces</span>
                <button
                  type="button"
                  className="icon-btn sb-new-team"
                  title="New team"
                  aria-label="New team"
                  onClick={teamMenu.toggle}
                >
                  <IconPlus size={14} />
                </button>
              </div>
              {teamMenu.isOpen && <CreateTeamPopover anchor={teamMenu.anchor} onClose={teamMenu.close} />}
              {teamspaces.map((team) => (
                <TeamSection key={team.id} team={team} onNavigate={onNavigate} onMove={onMove} />
              ))}
            </>
          )}
        </div>
        <SidebarTop placement="bottom" onSearch={onSearch} onNavigate={onNavigate} />
      </DragProvider>
    </nav>
  );
}
