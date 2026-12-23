import { createElement } from "react";
import type { RouteEntry } from "../../common/routing/index.ts";
import { ConsentView } from "./ConsentView.tsx";

export const oauthConsentRoutes: RouteEntry[] = [
  {
    id: "oauth.consent",
    pattern: "/oauth/consent",
    render: () => createElement(ConsentView),
  },
];
