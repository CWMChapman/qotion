import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { McpJsonRpcRequest, McpJsonRpcResponse, type ApiError } from "@tn/core/contracts";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { authenticate, McpHttpError } from "../mcp/auth.ts";
import { createToolEnv } from "../mcp/ctx.ts";
import { createWindowLimiter } from "../mcp/limits.ts";
import type { McpPrincipal } from "../mcp/ports.ts";
import {
  buildMcpServer,
  buildWwwAuthenticate,
  isAllowedOrigin,
  MCP_LIMIT,
  PREAUTH_LIMIT,
  type McpDeps,
} from "../mcp/server.ts";
import { routeSchema } from "./route-doc.ts";

const ONE_MIB = 1024 * 1024;

function setSecurityHeaders(reply: FastifyReply): FastifyReply {
  return reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
}

function sendApiError(o: {
  reply: FastifyReply;
  status: number;
  code: string;
  message: string;
  requestId: string;
}): FastifyReply {
  const body: ApiError = { error: { code: o.code, message: o.message, requestId: o.requestId } };
  return setSecurityHeaders(o.reply).code(o.status).send(body);
}

const mcpPostSchema = routeSchema({
  operationId: "mcpPost",
  summary: "Handle MCP JSON-RPC requests over Streamable HTTP",
  description:
    "Stateless MCP Streamable HTTP endpoint. Requires Authorization: Bearer (OAuth 2.1 JWT access token or tn_pat_ API token) on every request; cookies are ignored.",
  tags: ["mcp"],
  auth: "public",
  method: "POST",
  body: McpJsonRpcRequest,
  response: {
    status: 200,
    schema: McpJsonRpcResponse,
    description: "JSON-RPC 2.0 response from the MCP server",
    example: { jsonrpc: "2.0", id: 1, result: { tools: [] } },
  },
  errors: ["UNAUTHENTICATED", "INVALID_TOKEN", "FORBIDDEN"],
});

export const mcpPlugin: FastifyPluginAsync<McpDeps> = async (app, deps) => {
  const appOrigin = new URL(deps.appUrl).origin;
  const toolMap = new Map(deps.tools.map((tool) => [String(tool.name), tool]));
  const preAuthLimiter = createWindowLimiter({ ...PREAUTH_LIMIT, now: deps.now });
  const mcpLimiter = createWindowLimiter({ ...MCP_LIMIT, now: deps.now });

  const methodNotAllowed = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Allow", "POST");
    return sendApiError({ reply, status: 405, code: "METHOD_NOT_ALLOWED", message: "Method not allowed", requestId: req.id });
  };
  app.get("/mcp", { schema: { hide: true } }, methodNotAllowed);
  app.delete("/mcp", { schema: { hide: true } }, methodNotAllowed);

  app.post("/mcp", { schema: mcpPostSchema, bodyLimit: ONE_MIB }, async (req, reply) => {
    if (!isAllowedOrigin(req.headers.origin, appOrigin)) {
      return sendApiError({ reply, status: 403, code: "ORIGIN_REJECTED", message: "Origin rejected", requestId: req.id });
    }
    if (preAuthLimiter.isLimited(req.ip)) {
      return sendApiError({ reply, status: 429, code: "RATE_LIMITED", message: "Too many requests", requestId: req.id });
    }
    let principal: McpPrincipal;
    try {
      principal = await authenticate(req, deps.port);
    } catch (err) {
      if (!(err instanceof McpHttpError)) throw err;
      preAuthLimiter.hit(req.ip);
      reply.header("WWW-Authenticate", buildWwwAuthenticate(deps.appUrl, err.oauthError));
      const code = err.oauthError === "invalid_token" ? "INVALID_TOKEN" : "UNAUTHENTICATED";
      const message = err.oauthError === "invalid_token" ? "Invalid token" : "Authentication required";
      return sendApiError({ reply, status: 401, code, message, requestId: req.id });
    }
    const rateKey = principal.kind === "pat" ? `pat:${principal.tokenId}` : `oauth:${principal.consentId}`;
    const rate = mcpLimiter.hit(rateKey);
    if (!rate.allowed) {
      reply.header("Retry-After", String(rate.retryAfterSec));
      return sendApiError({ reply, status: 429, code: "RATE_LIMITED", message: "Too many requests", requestId: req.id });
    }
    const env = createToolEnv({ ...deps, principal, requestId: req.id });
    const server = buildMcpServer(toolMap, env, req.log);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.setHeader("Cache-Control", "no-store");
    reply.raw.setHeader("X-Content-Type-Options", "nosniff");
    reply.hijack();
    try {
      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } finally {
      await transport.close();
      await server.close();
    }
  });
};
