import { createElement } from "react";
import type { RouteEntry } from "../../common/routing/index.ts";
import { PageTopBarCrumbs } from "./components/PageTopBarCrumbs.tsx";
import { HomePage } from "./HomePage.tsx";
import { PageRoute } from "./PageRoute.tsx";

/** Home and `/p/:pageId` (served from `/api/v1`); top-bar breadcrumbs live in `PageTopBarCrumbs`. */
export const pageRoutes: RouteEntry[] = [
  {
    id: "home",
    pattern: "/u/:n/w/:slug",
    render: () => createElement(HomePage),
    crumbs: () => "Home",
  },
  {
    id: "page",
    pattern: "/u/:n/w/:slug/p/:pageId",
    render: (match) => createElement(PageRoute, { pageId: match.params["pageId"] ?? "" }),
    crumbs: (match) => createElement(PageTopBarCrumbs, { pageId: match.params["pageId"] ?? "" }),
  },
];
