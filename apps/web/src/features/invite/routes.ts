import { createElement } from "react";
import type { RouteEntry } from "../../common/routing/index.ts";
import { InviteTokenRoute } from "./InviteTokenRoute.tsx";
import { InviteView } from "./InviteView.tsx";

export const inviteRoutes: RouteEntry[] = [
  {
    id: "invite-token",
    pattern: "/invite/:token",
    render: (match) => createElement(InviteTokenRoute, { token: match.params.token ?? "" }),
  },
  {
    id: "invite",
    pattern: "/invite",
    render: () => createElement(InviteView),
  },
];
