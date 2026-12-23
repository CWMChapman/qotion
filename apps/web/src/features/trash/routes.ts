import { createElement } from "react";
import type { RouteEntry } from "../../common/routing/index.ts";
import { TrashPanel } from "./components/TrashPanel.tsx";

/** Workspace trash route `/u/:n/w/:slug/trash`. */
export const trashRoutes: RouteEntry[] = [
  {
    id: "trash",
    pattern: "/u/:n/w/:slug/trash",
    render: () => createElement(TrashPanel),
    crumbs: () => "Trash",
  },
];
