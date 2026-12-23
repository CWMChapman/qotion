import crypto from "node:crypto";
import {
  ACCOUNT_HEADER,
  ConsentId,
  USER_HEADER,
  UserId,
  type TokenScope,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { expect } from "vitest";
import { loadEnv } from "../../src/env.ts";
import { buildTestApp } from "./app.ts";
import { TEST_SECRET_ENV } from "./test-env.ts";

/**
 * The env the full app runs under in these tests: passwordless test sign-in and the memory mailer, with the shared
 * test secrets (see test-env.ts for why they must be fixed).
 */
export const FULL_ENV = {
  TEST_AUTH: "1",
  MAILER: "memory",
  ...TEST_SECRET_ENV,
};
type LightMyRequestResponse = Awaited<ReturnType<FastifyInstance["inject"]>>;
export const REDIRECT_URI = "http://127.0.0.1:47999/cb";

const APP_URL = loadEnv({ NODE_ENV: "test", DATABASE_URL: loadEnv().databaseUrl, ...FULL_ENV }).appUrl;
export const APP_ORIGIN = new URL(APP_URL).origin;
export const RESOURCE = `${APP_URL.replace(/\/+$/, "")}/mcp`;
const HOST = new URL(APP_URL).host;

/** The full composition root over the test database (test routes compiled in by the setup flag). */
export function buildFullApp(): Promise<FastifyInstance> {
  return buildTestApp({ full: { env: FULL_ENV } });
}

let ipCounter = 0;
/** A fresh client address per call: the OAuth and `/mcp` buckets are per address, so cases do not share them. */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

export type TestUser = { userId: UserId; email: string; cookie: string; headers: Record<string, string> };

/** Signs a fresh `@test.local` user in (device cookie) and returns the pinned-account headers a browser would send. */
export async function signInTestUser(app: FastifyInstance, label: string): Promise<TestUser> {
  const email = `${label}-${crypto.randomUUID().slice(0, 8)}@test.local`;
  const res = await app.inject({
    method: "POST",
    url: "/api/test/sign-in",
    headers: { origin: APP_ORIGIN, host: HOST, "content-type": "application/json" },
    payload: { email, name: label },
  });
  expect(res.statusCode).toBe(200);
  const { userId, accountIndex } = res.json<{ userId: string; accountIndex: number }>();
  const cookie = [res.headers["set-cookie"]].flat().map((c) => String(c).split(";")[0]).join("; ");
  return {
    userId: UserId.parse(userId),
    email,
    cookie,
    headers: { cookie, [ACCOUNT_HEADER]: String(accountIndex), [USER_HEADER]: userId },
  };
}

/** A browser-style JSON write as `user`: Origin, JSON body, pinned account. */
export function asUser(
  app: FastifyInstance,
  user: TestUser,
  req: { method: "GET" | "POST" | "DELETE" | "PATCH"; url: string; payload?: unknown },
): Promise<LightMyRequestResponse> {
  const write = req.method !== "GET";
  return app.inject({
    method: req.method,
    url: req.url,
    headers: { ...user.headers, ...(write ? { origin: APP_ORIGIN, "content-type": "application/json" } : {}) },
    ...(write ? { payload: JSON.stringify(req.payload ?? {}) } : {}),
  });
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
}

/** Dynamic client registration the way an MCP client does it: JSON, no `Origin`. */
export function registerClientRaw(
  app: FastifyInstance,
  opts: { clientName: string; redirectUri?: string; ip?: string },
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/api/auth/oauth2/register",
    remoteAddress: opts.ip ?? nextIp(),
    payload: { client_name: opts.clientName, redirect_uris: [opts.redirectUri ?? REDIRECT_URI] },
  });
}

export async function registerClient(app: FastifyInstance, opts: { clientName: string; ip?: string }): Promise<string> {
  const res = await registerClientRaw(app, opts);
  expect(res.statusCode).toBe(201);
  return res.json<{ client_id: string }>().client_id;
}

/** `GET /api/auth/oauth2/authorize` with the user's session cookie (and only that). */
export function authorizeRaw(
  app: FastifyInstance,
  opts: { user: TestUser | null; clientId: string; challenge: string; method?: string; redirectUri?: string },
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: "/api/auth/oauth2/authorize",
    remoteAddress: nextIp(),
    headers: opts.user === null ? {} : { cookie: opts.user.cookie },
    query: {
      response_type: "code",
      client_id: opts.clientId,
      redirect_uri: opts.redirectUri ?? REDIRECT_URI,
      scope: "openid offline_access",
      code_challenge: opts.challenge,
      code_challenge_method: opts.method ?? "S256",
      resource: RESOURCE,
    },
  });
}

/** The signed `oauthQuery` the consent page is opened with (the query string of the authorize redirect). */
export async function startAuthorize(
  app: FastifyInstance,
  opts: { user: TestUser; clientId: string; challenge: string },
): Promise<string> {
  const res = await authorizeRaw(app, opts);
  expect(res.statusCode).toBe(302);
  const location = String(res.headers.location);
  expect(location).toContain("/oauth/consent?");
  return location.split("?")[1] ?? "";
}

export function consentInfo(app: FastifyInstance, user: TestUser, oauthQuery: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: "/api/v1/oauth/consent-info",
    headers: user.headers,
    query: { oauthQuery },
  });
}

export function submitConsent(
  app: FastifyInstance,
  opts: { user: TestUser; oauthQuery: string; workspaceIds: WorkspaceId[]; accept?: boolean },
): Promise<LightMyRequestResponse> {
  return asUser(app, opts.user, {
    method: "POST",
    url: "/api/v1/oauth/consents",
    payload: { workspaceIds: opts.workspaceIds, oauthQuery: opts.oauthQuery, accept: opts.accept ?? true },
  });
}

/** Token endpoint call: form body, no `Origin`, as an MCP client sends it. */
export function tokenRequest(app: FastifyInstance, form: Record<string, string>): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/api/auth/oauth2/token",
    remoteAddress: nextIp(),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams(form).toString(),
  });
}

export function exchangeCode(
  app: FastifyInstance,
  opts: { clientId: string; code: string; verifier: string },
): Promise<LightMyRequestResponse> {
  return tokenRequest(app, {
    grant_type: "authorization_code",
    code: opts.code,
    code_verifier: opts.verifier,
    redirect_uri: REDIRECT_URI,
    client_id: opts.clientId,
    resource: RESOURCE,
  });
}

export function refreshTokens(
  app: FastifyInstance,
  opts: { clientId: string; refreshToken: string },
): Promise<LightMyRequestResponse> {
  return tokenRequest(app, {
    grant_type: "refresh_token",
    refresh_token: opts.refreshToken,
    client_id: opts.clientId,
    resource: RESOURCE,
  });
}

export function codeOf(consentResponse: LightMyRequestResponse): string {
  expect(consentResponse.statusCode).toBe(200);
  const code = new URL(consentResponse.json<{ redirectUri: string }>().redirectUri).searchParams.get("code");
  if (code === null) throw new Error("the consent redirect carries no code");
  return code;
}

export type McpToken = { accessToken: string; refreshToken: string; clientId: string; consentId: ConsentId };

/** The whole flow: DCR, authorize as `user`, consent-info, consent for `workspaceIds`, code exchange. */
export async function obtainMcpToken(
  app: FastifyInstance,
  opts: { user: TestUser; workspaceIds: WorkspaceId[]; clientName: string; clientId?: string },
): Promise<McpToken> {
  const clientId = opts.clientId ?? (await registerClient(app, { clientName: opts.clientName }));
  const { verifier, challenge } = pkcePair();
  const oauthQuery = await startAuthorize(app, { user: opts.user, clientId, challenge });
  const info = await consentInfo(app, opts.user, oauthQuery);
  expect(info.statusCode).toBe(200);
  const consent = await submitConsent(app, { user: opts.user, oauthQuery, workspaceIds: opts.workspaceIds });
  const tokens = await exchangeCode(app, { clientId, code: codeOf(consent), verifier });
  expect(tokens.statusCode).toBe(200);
  const body = tokens.json<{ access_token: string; refresh_token: string }>();
  const payload = JSON.parse(Buffer.from(body.access_token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
    consent_id: string;
  };
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    clientId,
    consentId: ConsentId.parse(payload.consent_id),
  };
}

/** A personal API token for `workspaceId`; `token` is the raw `tn_pat_` value (shown once). */
export async function createPat(
  app: FastifyInstance,
  opts: { user: TestUser; workspaceId: WorkspaceId; scope: TokenScope },
): Promise<{ token: string; tokenId: string }> {
  const res = await asUser(app, opts.user, {
    method: "POST",
    url: `/api/v1/workspaces/${opts.workspaceId}/api-tokens`,
    payload: { name: "test token", scope: opts.scope },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json<{ token: string; info: { id: string } }>();
  return { token: body.token, tokenId: body.info.id };
}

export type ToolResult = { isError: boolean; text: string; code: string | null; structured: Record<string, unknown> | null };

/** One raw `POST /mcp` JSON-RPC call. */
export function mcpPost(
  app: FastifyInstance,
  opts: { token?: string; ip?: string; headers?: Record<string, string>; body: unknown },
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/mcp",
    remoteAddress: opts.ip ?? nextIp(),
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(opts.token === undefined ? {} : { authorization: `Bearer ${opts.token}` }),
      ...opts.headers,
    },
    payload: JSON.stringify(opts.body),
  });
}

/** A `tools/call` as the bearer; returns the tool result (the error code when the tool failed). */
export async function callTool(
  app: FastifyInstance,
  opts: { token: string; name: string; args?: Record<string, unknown> },
): Promise<ToolResult> {
  const res = await mcpPost(app, {
    token: opts.token,
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: opts.name, arguments: opts.args ?? {} } },
  });
  expect(res.statusCode, res.body).toBe(200);
  const result = res.json<{
    result: { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> };
  }>().result;
  const text = result.content[0]?.text ?? "";
  const code = result.isError === true ? (JSON.parse(text) as { error: { code: string } }).error.code : null;
  return { isError: result.isError === true, text, code, structured: result.structuredContent ?? null };
}

export async function listToolNames(app: FastifyInstance, token: string): Promise<string[]> {
  const res = await mcpPost(app, { token, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ result: { tools: Array<{ name: string }> } }>().result.tools.map((t) => t.name);
}
