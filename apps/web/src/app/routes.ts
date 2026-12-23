import type { RouteEntry } from "../common/routing/index.ts";
import { accountRoutes } from "../features/account/index.ts";
import { inviteRoutes } from "../features/invite/index.ts";
import { notificationRoutes } from "../features/notifications/index.ts";
import { oauthConsentRoutes } from "../features/oauth-consent/index.ts";
import { pageRoutes } from "../features/page/index.ts";
import { searchRoutes } from "../features/search/index.ts";
import { settingsRoutes } from "../features/settings/routes.ts";
import { trashRoutes } from "../features/trash/index.ts";

/** App route registry composing account, invite, OAuth consent, notification deep link, page, search, trash, and settings routes. */
export const routes: readonly RouteEntry[] = [
  ...accountRoutes,
  ...inviteRoutes,
  ...oauthConsentRoutes,
  ...notificationRoutes,
  ...pageRoutes,
  ...searchRoutes,
  ...trashRoutes,
  ...settingsRoutes,
];
