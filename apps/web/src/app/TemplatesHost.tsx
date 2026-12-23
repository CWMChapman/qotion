import { useEffect, useMemo, useSyncExternalStore, type ReactElement } from "react";
import { useAccount, useMcpAvailable } from "../features/account/index.ts";
import { sidebarActions, sidebarStore } from "../features/sidebar/index.ts";
import { closeTemplates, placeNewPage, TemplateGallery, useTemplates, type TemplatesContext } from "../features/templates/index.ts";
import { workspacePath } from "../common/routing/index.ts";
import { useNewPageTeam } from "./useNewPageTeam.ts";

/** The template gallery over the shell: it gets the teams to choose from, and its new page opens in the app. */
export function TemplatesHost(): ReactElement | null {
  const open = useTemplates((state) => state.open);
  // Leaving the workspace closes the gallery. Here, not in the gallery: StrictMode runs a new component's cleanup at
  // once, and this one mounts with the shell, while the gallery is closed.
  useEffect(() => closeTemplates, []);
  return open ? <OpenGallery /> : null;
}

function OpenGallery(): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const sidebarTeams = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().teams);
  const newPageTeam = useNewPageTeam();
  const ws = { n: String(accountIndex), slug: workspace.slug };
  // Shown while still unknown: the settings page it links to has the last word.
  const available = useMcpAvailable() !== false;
  const ctx = useMemo<TemplatesContext>(() => ({ account: accountIndex, userId, workspaceId: workspace.id }), [accountIndex, userId, workspace.id]);
  // The personal team is the sidebar's Private section, first there and here.
  const personal = sidebarTeams.filter((team) => team.kind === "personal").map((team) => ({ id: team.id, name: "Private" }));
  const teams = [...personal, ...sidebarTeams.filter((team) => team.kind !== "personal").map(({ id, name }) => ({ id, name }))];
  return (
    <TemplateGallery
      ctx={ctx}
      teams={teams}
      defaultTeamId={newPageTeam()}
      notion={{ workspace: { id: workspace.id, name: workspace.name }, connectPath: workspacePath(ws, "settings/connections"), available }}
      onCreated={(page, placed) =>
        void placeNewPage({ ctx, page, ...placed, ws, reload: sidebarActions.load })}
    />
  );
}
