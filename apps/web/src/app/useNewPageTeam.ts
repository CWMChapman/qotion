import { useCallback } from "react";
import type { TeamId } from "@tn/core/contracts";
import { matchRoutes, useLocation } from "../common/routing/index.ts";
import { useAccountStore } from "../features/account/index.ts";
import { sidebarStore } from "../features/sidebar/index.ts";
import { chooseNewPageTeamId } from "./newPageTarget.ts";
import { routes } from "./routes.ts";

/** Where a new page lands right now: the teamspace of the open page, or else the user's Private section. */
export function useNewPageTeam(): () => TeamId | null {
  const location = useLocation();
  const workspace = useAccountStore((state) => state.workspace);
  return useCallback(() => {
    const state = sidebarStore.getState();
    const matched = matchRoutes(routes, location);
    const pageId = matched?.entry.id === "page" ? matched.match.params["pageId"] : undefined;
    const currentPage = pageId === undefined ? undefined : Object.values(state.pages).find((p) => p.id === pageId);
    return chooseNewPageTeamId({
      sidebarTeams: state.teams,
      workspaceTeams: workspace?.teams ?? [],
      ...(currentPage === undefined ? {} : { currentTeamId: currentPage.teamId }),
    });
  }, [location, workspace]);
}
