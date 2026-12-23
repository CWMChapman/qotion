import { createElement, useEffect, type ReactElement } from "react";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { navigate, workspacePath, type RouteEntry } from "../../common/routing/index.ts";
import { SettingsView } from "./SettingsView.tsx";

/** `/settings` without a tab: the section list on mobile; on desktop it becomes the Appearance tab. */
function SettingsIndex({ n, slug }: { n: string; slug: string }): ReactElement | null {
  const mobile = useIsMobile();
  useEffect(() => {
    if (!mobile) navigate(workspacePath({ n, slug }, "settings/appearance"), { replace: true });
  }, [mobile, n, slug]);
  return mobile ? createElement(SettingsView, { tab: undefined }) : null;
}

/** Settings route `/u/:n/w/:slug/settings/:tab`; only `appearance` exists. */
export const settingsRoutes: RouteEntry[] = [
  {
    id: "settings.index",
    pattern: "/u/:n/w/:slug/settings",
    render: (match) =>
      createElement(SettingsIndex, { n: match.params["n"] ?? "", slug: match.params["slug"] ?? "" }),
    crumbs: () => "Settings",
  },
  {
    id: "settings",
    pattern: "/u/:n/w/:slug/settings/:tab",
    render: (match) => createElement(SettingsView, { tab: match.params.tab }),
    crumbs: () => "Settings",
  },
];
