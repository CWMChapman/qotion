import { useCallback, useEffect } from "react";
import type { ReactElement, ReactNode } from "react";
import { startTypeAhead } from "../common/focus/index.ts";
import { activeWorkspace, LocationOverride, matchRoutes, navigate, pagePath, useLocation } from "../common/routing/index.ts";
import type { RouterLocation } from "../common/routing/index.ts";
import { Toaster } from "../common/ui/index.ts";
import { AccountGate, useAccountStore } from "../features/account/index.ts";
import { useDatabaseScope } from "../features/database/useStore.ts";
import { onNewPageRequest } from "../features/page/index.ts";
import { openSearch as openSearchModal, SearchModal } from "../features/search/index.ts";
import { SettingsModal } from "../features/settings/SettingsModal.tsx";
import { ThemeSync } from "../features/settings/ThemeSync.tsx";
import { Sidebar, sidebarActions } from "../features/sidebar/index.ts";
import { AppShell } from "./AppShell.tsx";
import { isBareRoute } from "./bareRoutes.ts";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { NotFound } from "./NotFound.tsx";
import { TemplatesHost } from "./TemplatesHost.tsx";
import { TopBar } from "./TopBar.tsx";
import { routes } from "./routes.ts";
import { useIsMobile } from "./useIsMobile.ts";
import { useNewPageTeam } from "./useNewPageTeam.ts";
import { useSettingsBackground } from "./useSettingsBackground.ts";
import { useShortcuts } from "./useShortcuts.ts";
import { useSidebarOpen } from "./useSidebarOpen.ts";

/**
 * Top-level router: account and workspace-less routes render bare; workspace URLs (matched or not) render in the gate and shell.
 * One error boundary stays mounted across navigation, so only the content that changed re-renders.
 */
export function App(): ReactElement {
  const location = useLocation();
  const isMobile = useIsMobile();
  const { modal, content } = useSettingsBackground(location, isMobile);
  // Opening the Settings modal leaves the page under it, so it must not count as a new route.
  const routeKey = `${content.pathname}${content.search}`;
  return <ErrorBoundary resetKey={routeKey}>{routeContent(location, content, modal)}</ErrorBoundary>;
}

function routeContent(location: RouterLocation, content: RouterLocation, modal: boolean): ReactNode {
  const matched = matchRoutes(routes, location);
  const workspace = activeWorkspace(location.pathname);
  // A matched route outside a workspace (e.g. the `/n/:id` deep link) resolves its own account.
  if (matched !== null && (isBareRoute(matched.entry.id) || workspace === null)) {
    return matched.entry.render(matched.match);
  }
  if (workspace === null) return <NotFound />;
  const { n, slug } = workspace;
  // Keyed by workspace: switching workspace or account starts from a fresh shell.
  return (
    <AccountGate key={`${n}/${slug}`} n={n} slug={slug}>
      <ThemeSync account={Number(n)} />
      <DatabaseScope />
      <WorkspaceShell content={content} modal={modal} />
    </AccountGate>
  );
}

/** Binds the database store to the active account and workspace (bind, /ws events, reset) for the whole gate. */
function DatabaseScope(): null {
  useDatabaseScope();
  return null;
}

function blurTextField(): void {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return;
  if (el.isContentEditable || el.matches("input, textarea")) el.blur();
}

/** Workspace shell composing routing, sidebar, topbar, peek state, and search modal. */
function WorkspaceShell({ content, modal }: { content: RouterLocation; modal: boolean }): ReactElement {
  const location = useLocation();
  const isMobile = useIsMobile();
  const userId = useAccountStore((state) => state.current?.user.userId);
  const { sidebarOpen, toggleSidebar, closeSidebar, closeSidebarOnMobile } = useSidebarOpen(isMobile, userId);
  const openSearch = useCallback(() => {
    closeSidebarOnMobile();
    openSearchModal();
  }, [closeSidebarOnMobile]);
  const newPageTeam = useNewPageTeam();
  // Notion behaviour: "New page" lands in the user's Private section unless the open page is in a
  // teamspace, in which case it lands in that teamspace. Then opens the new page.
  const handleNewPage = useCallback(() => {
    closeSidebarOnMobile();
    const currentWorkspace = activeWorkspace(location.pathname);
    if (currentWorkspace === null) return;
    const targetId = newPageTeam();
    if (targetId === null) return;
    // Until the new page exists, typed keys must not land in the one still open.
    blurTextField();
    const typed = startTypeAhead();
    sidebarActions.create({ teamId: targetId, parentPageId: null, afterId: null }).then(
      (id) => {
        if (id === null) return typed.cancel();
        typed.finish(id);
        navigate(pagePath(currentWorkspace, id));
      },
      (error: unknown) => {
        typed.cancel();
        throw error;
      },
    );
  }, [closeSidebarOnMobile, location, newPageTeam]);

  useShortcuts({ onSearch: openSearch, onToggleSidebar: toggleSidebar, onNewPage: handleNewPage });

  useEffect(() => onNewPageRequest(handleNewPage), [handleNewPage]);

  // `shown` is the page; under the desktop Settings modal it differs from the URL's route.
  const matched = matchRoutes(routes, location);
  const shown = modal ? matchRoutes(routes, content) : matched;
  const crumbs = shown !== null && shown.entry.crumbs !== undefined ? shown.entry.crumbs(shown.match) : null;
  const peekOpen = shown !== null && shown.match.query.has("peek");

  return (
    <AppShell
      sidebarOpen={sidebarOpen}
      peekOpen={peekOpen}
      onCloseSidebar={closeSidebar}
      sidebar={(
        <Sidebar
          onSearch={openSearch}
          onCollapse={closeSidebar}
          onNavigate={closeSidebarOnMobile}
          onNewPage={handleNewPage}
        />
      )}
      topbar={<TopBar sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} crumbs={crumbs} />}
      overlays={(
        <>
          {modal && matched !== null && (
            <ErrorBoundary resetKey={location.pathname}>
              {/* `/settings` without a tab renders only its redirect. */}
              {matched.entry.id === "settings"
                ? <SettingsModal tab={matched.match.params["tab"]} />
                : matched.entry.render(matched.match)}
            </ErrorBoundary>
          )}
          <SearchModal />
          <TemplatesHost />
          <Toaster />
        </>
      )}
    >
      {/* The page reads its own location, not the Settings URL over it. */}
      <LocationOverride location={modal ? content : null}>
        {shown !== null ? shown.entry.render(shown.match) : <NotFound />}
      </LocationOverride>
    </AppShell>
  );
}
