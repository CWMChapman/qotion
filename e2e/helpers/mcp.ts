import type { Page, Route } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

/** Loopback redirect the Node SDK client registers; the browser never listens on it, Playwright intercepts it. */
export const CALLBACK_URL = "http://127.0.0.1:47999/callback";
const CALLBACK_GLOB = "http://127.0.0.1:47999/**";
export const CLIENT_NAME = "cuj7-agent";

export type Json = Record<string, unknown>;

function serverBase(): string {
  return process.env["BASE_URL"] ?? "http://localhost:4319/";
}

/** The MCP endpoint of the running slot server (`BASE_URL` origin + `/mcp`). */
export function mcpUrl(): URL {
  return new URL("/mcp", serverBase());
}

/** In-memory OAuth client state for one test: dynamic client info, tokens and the PKCE verifier. */
export class MemoryOAuthProvider implements OAuthClientProvider {
  authorizationUrl: URL | null = null;
  private info: OAuthClientInformationMixed | undefined;
  private stored: OAuthTokens | undefined;
  private verifier: string | undefined;

  get redirectUrl(): string {
    return CALLBACK_URL;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: CLIENT_NAME,
      redirect_uris: [CALLBACK_URL],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.info;
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.info = info;
  }

  tokens(): OAuthTokens | undefined {
    return this.stored;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.stored = tokens;
  }

  /** The SDK hands over the authorization URL; the test opens it in a browser page. */
  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }

  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }

  codeVerifier(): string {
    if (this.verifier === undefined) throw new Error("no PKCE verifier was saved");
    return this.verifier;
  }
}

export interface AuthCodeCapture {
  /** Resolves with the `code` of the first callback the page requests. */
  code: Promise<string>;
}

/**
 * Routes the loopback callback in `page` so the browser never needs a listener. The promise is kept in
 * an object: returned bare from an async function it would be adopted by `await` and block until the
 * browser step has run.
 */
export async function captureAuthCode(page: Page): Promise<AuthCodeCapture> {
  let settle: (code: string) => void = () => undefined;
  let fail: (err: Error) => void = () => undefined;
  const code = new Promise<string>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  await page.route(CALLBACK_GLOB, async (route: Route) => {
    const url = new URL(route.request().url());
    const value = url.searchParams.get("code");
    await route.fulfill({ status: 200, contentType: "text/plain", body: "authorized" });
    if (value === null) fail(new Error(`callback without a code: ${url.search}`));
    else settle(value);
  });
  return { code };
}

export function oauthTransport(provider: OAuthClientProvider): StreamableHTTPClientTransport {
  return new StreamableHTTPClientTransport(mcpUrl(), { authProvider: provider });
}

export function bearerTransport(token: string): StreamableHTTPClientTransport {
  return new StreamableHTTPClientTransport(mcpUrl(), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export function newClient(): Client {
  return new Client({ name: CLIENT_NAME, version: "1.0.0" });
}

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function field(obj: Json, key: string): string {
  const value = obj[key];
  if (typeof value !== "string") throw new Error(`MCP result: "${key}" is not a string`);
  return value;
}

function list(obj: Json, key: string): Json[] {
  const value = obj[key];
  if (!Array.isArray(value) || !value.every(isJson)) throw new Error(`MCP result: "${key}" is not a list`);
  return value;
}

/**
 * Calls a tool and returns its `structuredContent`. Tool errors (`isError`) throw with the text of the
 * result, so a failed step names its cause.
 */
export async function callTool(client: Client, name: string, args: Json): Promise<Json> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError === true) {
    throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  }
  const content = result.structuredContent;
  if (!isJson(content)) throw new Error(`${name}: no structuredContent`);
  return content;
}

export interface WorkspaceInfo {
  id: string;
  slug: string;
  teamId: string;
}

export function parseWorkspaces(result: Json): WorkspaceInfo[] {
  return list(result, "workspaces").map((ws) => {
    const teams = list(ws, "teams");
    const first = teams[0];
    if (first === undefined) throw new Error("workspace has no team");
    return { id: field(ws, "id"), slug: field(ws, "slug"), teamId: field(first, "id") };
  });
}

export interface CreatedDatabase {
  id: string;
  url: string;
}

export function parseCreatedDatabase(result: Json): CreatedDatabase {
  return { id: field(result, "id"), url: field(result, "url") };
}

export interface PageRef {
  id: string;
  url: string;
}

export function parsePageRefs(result: Json): PageRef[] {
  return list(result, "pages").map((page) => ({ id: field(page, "id"), url: field(page, "url") }));
}

export function parseRowTitles(result: Json): string[] {
  return list(result, "rows").map((row) => field(row, "title"));
}
