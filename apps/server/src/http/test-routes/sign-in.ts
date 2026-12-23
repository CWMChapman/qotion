import {
  ERROR_STATUS,
  MAX_DEVICE_ACCOUNTS,
  TestSignInRequest,
  TestSignInResponse,
  UserId,
  type ApiError,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { isLocalAppUrl } from "../../env-exposure.ts";
import { AppError } from "../../errors.ts";
import type { Auth } from "../../infra/auth/port.ts";
import { routeSchema } from "../route-doc.ts";
import { TEST_ROUTES_MARKER } from "./marker.ts";

export { testAuthPlugin } from "../../infra/auth/test-auth-plugin.ts";

const AUTH_RATE_LIMIT = { bucket: "auth", max: 20, windowMs: 60_000, keyBy: "ip" } as const;

export interface EnsureTestUserInput {
  email: string;
  name: string;
}

export interface SignInRoutesOptions {
  auth: Auth;
  appUrl: string;
  hasPendingInvite: (email: string) => Promise<boolean>;
}

function parseCookieHeader(raw: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (raw === undefined || raw.length === 0) return cookies;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name.length > 0) cookies.set(name, value);
  }
  return cookies;
}

function applySetCookies(cookies: Map<string, string>, setCookies: readonly string[]): void {
  for (const line of setCookies) {
    const [pair = "", ...attrs] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const maxAge = attrs.map((a) => a.trim().toLowerCase()).find((a) => a.startsWith("max-age="));
    if (value === "" || maxAge === "max-age=0") cookies.delete(name);
    else if (name.length > 0) cookies.set(name, value);
  }
}

function headersWithCookies(rawCookie: string | undefined, setCookies: readonly string[]): Headers {
  const cookies = parseCookieHeader(rawCookie);
  applySetCookies(cookies, setCookies);
  const headers = new Headers();
  if (cookies.size > 0) {
    headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  }
  return headers;
}

const JsonRecord = z.record(z.string(), z.unknown());

async function readJsonRecord(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JsonRecord.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function throwAuthFailure(status: number, body: Record<string, unknown> | null, context: string): never {
  const code = typeof body?.["code"] === "string" ? body["code"] : undefined;
  if (code === "SIGNUP_CLOSED") throw new AppError("SIGNUP_CLOSED");
  if (status === 403) throw new AppError("FORBIDDEN");
  if (status === 400) throw new AppError("VALIDATION_FAILED");
  throw new Error(`${context} failed with status ${status}`);
}

/**
 * In-process helper that creates or looks up a verified `@test.local` user without setting
 * session cookies. Rejects Google-linked users and non-`@test.local` addresses.
 */
export async function ensureTestUser(auth: Auth, input: EnsureTestUserInput): Promise<UserId> {
  const req = new Request(`http://localhost/api/auth/${TEST_ROUTES_MARKER}/ensure-user`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const res = await auth.handle(req);
  const body = await readJsonRecord(res);
  if (!res.ok) throwAuthFailure(res.status, body, "ensureTestUser");
  return UserId.parse(body?.["userId"]);
}

const SIGN_IN_SCHEMA = routeSchema({
  operationId: "testSignIn",
  summary: "Sign in as a test user",
  description:
    "Test-only route that creates or signs in a @test.local user and sets the multi-session device cookie.",
  tags: ["test-only"],
  auth: "public",
  method: "POST",
  body: TestSignInRequest,
  response: {
    status: 200,
    schema: TestSignInResponse,
    description: "Signed-in test user and assigned device account index",
    example: {
      userId: "01950000-0000-7000-8000-000000000001",
      accountIndex: 0,
      created: true,
    },
  },
  errors: ["FORBIDDEN", "NOT_FOUND", "SIGNUP_CLOSED", "ACCOUNT_LIMIT"],
});

/**
 * Test-only sign-in routes mounted under `/api/test`. Rejects requests whose `Host` header does
 * not match `appUrl` with 404. On a non-loopback `appUrl` (the tailnet preview), also refuses an
 * invited address: a caller must not take it over and read its invite mail from the outbox.
 */
export function signInRoutes(opts: SignInRoutesOptions): FastifyPluginAsync {
  const { auth, appUrl, hasPendingInvite } = opts;
  const refuseInvitees = !isLocalAppUrl(appUrl);
  const expectedHost = new URL(appUrl).host.toLowerCase();
  const appOrigin = new URL(appUrl).origin;
  const signInUrl = new URL(`/api/auth/${TEST_ROUTES_MARKER}/sign-in`, appUrl).toString();

  return async (app) => {
    app.addHook("onRequest", async (req, reply) => {
      const host = req.headers.host;
      if (typeof host !== "string" || host.toLowerCase() !== expectedHost) {
        const body: ApiError = {
          error: { code: "NOT_FOUND", message: "Not found", requestId: req.id },
        };
        return reply.code(ERROR_STATUS.NOT_FOUND).send(body);
      }
    });

    const typed = app.withTypeProvider<ZodTypeProvider>();
    typed.post(
      "/sign-in",
      { config: { rateLimit: AUTH_RATE_LIMIT }, schema: SIGN_IN_SCHEMA },
      async (req, reply) => {
        if (refuseInvitees && (await hasPendingInvite(req.body.email))) {
          throw new AppError("FORBIDDEN", "This address has a pending invite; test sign-in is off for it here");
        }
        const headers = new Headers({ "content-type": "application/json", origin: appOrigin });
        const rawCookie = typeof req.headers.cookie === "string" ? req.headers.cookie : undefined;
        // A device holds MAX_DEVICE_ACCOUNTS; one more would leave a live session no cookie points at (S2).
        if ((await auth.listAccounts(headersWithCookies(rawCookie, []))).length >= MAX_DEVICE_ACCOUNTS) {
          throw new AppError("ACCOUNT_LIMIT");
        }
        if (rawCookie !== undefined && rawCookie.length > 0) headers.set("cookie", rawCookie);

        const authRes = await auth.handle(
          new Request(signInUrl, {
            method: "POST",
            headers,
            body: JSON.stringify({ email: req.body.email, name: req.body.name }),
          }),
        );
        const body = await readJsonRecord(authRes);
        if (!authRes.ok) throwAuthFailure(authRes.status, body, "testSignIn");

        const userId = UserId.parse(body?.["userId"]);
        const created = body?.["created"] === true;
        const setCookies = authRes.headers.getSetCookie();
        if (setCookies.length > 0) reply.header("set-cookie", setCookies);

        const accounts = await auth.listAccounts(headersWithCookies(rawCookie, setCookies));
        const match = accounts.findLast((a) => a.user.id === userId);
        if (match === undefined) {
          throw new Error("testSignIn: signed-in user missing from device accounts");
        }
        return { userId, accountIndex: match.index, created };
      },
    );
  };
}
