import { GoogleCallbackQuery, OidcSignInRequest, OidcSignInResponse } from "@tn/core/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../../errors.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { Auth } from "../../../infra/auth/port.ts";
import { copySetCookie, toWebHeaders } from "../http-adapters.ts";

/** What the Google routes do too, passed in so neither file imports the other. */
type Shared = {
  deviceIsFull(auth: Auth, req: FastifyRequest): Promise<boolean>;
  finishSignIn(auth: Auth, provider: "oidc", io: { req: FastifyRequest; reply: FastifyReply }): Promise<FastifyReply>;
};

const AUTH_RATE_LIMIT = { bucket: "auth", max: 20, windowMs: 60_000, keyBy: "ip" } as const;

/** Sign-in at the operator's own OpenID Connect provider: start, and the callback the provider sends the browser to. */
export function oidcRoutes(app: FastifyInstance, auth: Auth, shared: Shared): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    "/api/v1/accounts/oidc",
    {
      config: { rateLimit: AUTH_RATE_LIMIT },
      schema: routeSchema({
        operationId: "startOidcSignIn",
        summary: "Start OpenID Connect sign-in",
        description:
          "Returns the authorization URL of the server's own OpenID Connect provider and sets the OAuth state cookie. " +
          "NOT_FOUND when none is configured (`capabilities.oidc` in the metadata). The browser then lands on /sign-in/done.",
        tags: ["accounts"],
        auth: "device",
        body: OidcSignInRequest,
        response: { status: 200, schema: OidcSignInResponse, description: "Where to send the browser", example: { url: "https://id.example.com/authorize?client_id=example" } },
        errors: ["NOT_FOUND", "ACCOUNT_LIMIT"],
      }),
    },
    async (req, reply) => {
      if (await shared.deviceIsFull(auth, req)) throw new AppError("ACCOUNT_LIMIT");
      const { url, setCookie } = await auth.oidcSignIn(toWebHeaders(req.headers), req.body.next);
      copySetCookie(setCookie, reply);
      return { url };
    },
  );

  typed.get(
    "/api/auth/callback/oidc",
    {
      config: { rateLimit: AUTH_RATE_LIMIT },
      schema: routeSchema({
        operationId: "oidcCallback",
        summary: "OpenID Connect sign-in callback",
        description:
          "Where the provider sends the browser back. Creates the session cookie and redirects to /sign-in/done; a device " +
          "already holding 5 accounts goes to /sign-in?error=account_limit and any other failure to /sign-in?error=oidc.",
        tags: ["accounts"],
        auth: "public",
        querystring: GoogleCallbackQuery,
        response: { status: 302, description: "Redirect to the sign-in landing page" },
        errors: [],
      }),
    },
    (req, reply) => shared.finishSignIn(auth, "oidc", { req, reply }),
  );
}
