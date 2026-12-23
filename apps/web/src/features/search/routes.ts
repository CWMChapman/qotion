import { createElement } from "react";
import type { RouteEntry } from "../../common/routing/index.ts";
import { SearchView } from "./components/SearchView.tsx";

/** Workspace search route `/u/:n/w/:slug/search`. */
export const searchRoutes: RouteEntry[] = [
  {
    id: "search",
    pattern: "/u/:n/w/:slug/search",
    render: (match) => createElement(SearchView, { initialQuery: match.query.get("q") ?? "" }),
    crumbs: () => "Search",
  },
];
