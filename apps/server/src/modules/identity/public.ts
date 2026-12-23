export { identityRoutes } from "./routes.ts";
export { createAuth } from "../../infra/auth/instance.ts";
export { findUserByEmail, getUsersByIds } from "./users.ts";
export { createProfileService, type ProfileService } from "./service.ts";
export type { Auth, AuthUser } from "../../infra/auth/port.ts";
