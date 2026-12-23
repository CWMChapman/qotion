import { createElement } from "react";
import type { RouteEntry } from "../../common/routing/index.ts";
import { DeepLinkView } from "./DeepLinkView.tsx";

export const notificationRoutes: readonly RouteEntry[] = [
  {
    id: "notification-deeplink",
    pattern: "/n/:notificationId",
    render: (match) =>
      createElement(DeepLinkView, {
        notificationId: match.params["notificationId"] ?? "",
        userIdParam: match.query.get("u"),
        pathname: match.pathname,
        search: match.query.toString() === "" ? "" : `?${match.query.toString()}`,
      }),
  },
];
