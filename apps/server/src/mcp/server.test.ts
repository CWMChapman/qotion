import { MCP_SERVER_INSTRUCTIONS, type ConsentId, type McpToolName, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../../test/harness/app.ts";
import type { McpAuthPort, McpServices } from "./ports.ts";
import { mcpPlugin } from "../http/mcp-routes.ts";
import { defineToolDef } from "./tool.ts";

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const WS_A = "01950000-0000-7000-8000-00000000000a" as WorkspaceId;
const CONSENT_ID = "01950000-0000-7000-8000-000000000020" as ConsentId;
const VALID_TOKEN = "valid-oauth-jwt";
const APP_URL = "http://localhost:4404";

const echoTool = defineToolDef({
  name: "echo" as McpToolName,
  input: z.strictObject({ text: z.string().min(1) }),
  output: z.object({ echoed: z.string() }),
  write: false,
  run: async (_env, input) => ({ echoed: input.text }),
});

const fakePort: McpAuthPort = {
  verifyAccessToken: async (token) =>
    token === VALID_TOKEN
      ? { userId: USER_ID, clientId: "client-1", consentId: CONSENT_ID, expiresAt: new Date("2026-12-31T00:00:00Z") }
      : null,
  verifyApiToken: async () => null,
  grantedWorkspaces: async ({ consentId }) =>
    consentId === CONSENT_ID ? [{ workspaceId: WS_A, createdAt: new Date("2026-01-01T00:00:00Z") }] : [],
  memberSince: async (_userId, workspaceId) => (workspaceId === WS_A ? new Date("2025-12-01T00:00:00Z") : null),
  locate: async () => null,
};

let nowMs = 1_700_000_000_000;

describe("mcpPost", () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>;

  beforeAll(async () => {
    app = await buildTestApp({
      plugins: [
        {
          plugin: mcpPlugin as never,
          opts: {
            port: fakePort,
            services: {} as McpServices,
            tools: [echoTool],
            appUrl: APP_URL,
            now: () => new Date(nowMs),
            newId: () => "id-1",
          },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects missing bearer with 401 and WWW-Authenticate resource_metadata", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toContain(`resource_metadata="${APP_URL}/.well-known/oauth-protected-resource/mcp"`);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects Mcp-Session-Id without bearer with 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { "mcp-session-id": "some-session" },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects cookie-only request with 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { cookie: "better-auth.session_token=abc" },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects foreign Origin with 403", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { origin: "http://evil", authorization: `Bearer ${VALID_TOKEN}` },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("returns 405 with Allow: POST for GET /mcp", async () => {
    const res = await app.inject({ method: "GET", url: "/mcp" });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe("POST");
  });

  it("lists echo tool with JSON schema and annotations on tools/list", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: `Bearer ${VALID_TOKEN}`,
        accept: "application/json, text/event-stream",
      },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    const body = res.json();
    expect(body.result.tools).toEqual([
      expect.objectContaining({
        name: "echo",
        inputSchema: expect.objectContaining({ type: "object", properties: { text: expect.any(Object) } }),
        annotations: { readOnlyHint: true },
      }),
    ]);
  });

  it("sends the server instructions in the initialize result", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${VALID_TOKEN}`, accept: "application/json, text/event-stream" },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().result.instructions).toBe(MCP_SERVER_INSTRUCTIONS);
  });

  it("returns structuredContent on valid tools/call and isError VALIDATION_FAILED on invalid input", async () => {
    const ok = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: `Bearer ${VALID_TOKEN}`,
        accept: "application/json, text/event-stream",
      },
      payload: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "echo", arguments: { text: "hi" } } },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().result.structuredContent).toEqual({ echoed: "hi" });

    const bad = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: `Bearer ${VALID_TOKEN}`,
        accept: "application/json, text/event-stream",
      },
      payload: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { text: "" } } },
    });
    expect(bad.statusCode).toBe(200);
    const badResult = bad.json().result;
    expect(badResult.isError).toBe(true);
    expect(JSON.parse(badResult.content[0].text)).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
  });

  it("documents /mcp in OpenAPI spec with summary and example", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    const post = spec.paths["/mcp"]?.post;
    expect(post).toBeDefined();
    expect(post.operationId).toBe("mcpPost");
    expect(post.summary.length).toBeGreaterThan(0);
    expect(post.responses["200"].content["application/json"].example).toBeDefined();
  });

  it("returns 429 after 30 invalid bearer attempts from one address in a minute", async () => {
    nowMs += 120_000;
    for (let i = 0; i < 30; i += 1) {
      const r = await app.inject({
        method: "POST",
        url: "/mcp",
        headers: { authorization: "Bearer invalid-token" },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(r.statusCode).toBe(401);
    }
    const limited = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: "Bearer invalid-token" },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(limited.statusCode).toBe(429);
  });
});
