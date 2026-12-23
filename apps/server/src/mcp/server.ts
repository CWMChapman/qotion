import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { MCP_SERVER_INSTRUCTIONS, MCP_TOOL_DESCRIPTIONS, MCP_TOOL_SCHEMAS } from "@tn/core/contracts";
import { z } from "zod";
import { AppError } from "../errors.ts";
import type { McpHttpError } from "./auth.ts";
import { assertToolScope } from "./ctx.ts";
import { formatErrorPayload, toToolError } from "./errors.ts";
import { rootJsonSchema } from "./json-schema.ts";
import type { McpAuthPort, McpServices } from "./ports.ts";
import type { ToolDef, ToolEnv } from "./tool.ts";

export interface McpDeps {
  port: McpAuthPort;
  services: McpServices;
  tools: readonly ToolDef<z.ZodType, z.ZodType>[];
  appUrl: string;
  now: () => Date;
  newId: () => string;
}

export const PREAUTH_LIMIT = { max: 30, windowMs: 60_000 } as const;
export const MCP_LIMIT = { max: 120, windowMs: 60_000 } as const;
const JsonObjectSchema = z.looseObject({ type: z.literal("object") });
const JsonRecord = z.record(z.string(), z.unknown());
/** The batch fields whose length a call's log line reports; nothing else of the arguments is read. */
const BatchArgs = z.looseObject({ pages: z.array(z.unknown()).optional(), page_ids: z.array(z.unknown()).optional() });

/** Where each tool call is logged: the request's logger (Fastify's `req.log`). */
export type McpCallLog = { info(obj: object, msg: string): void };

function itemCount(args: unknown): number | undefined {
  const parsed = BatchArgs.safeParse(args);
  return parsed.success ? (parsed.data.pages?.length ?? parsed.data.page_ids?.length) : undefined;
}

/**
 * One line per tool call: the tool, its outcome (ok or the error code), the duration and, for a batch, its item
 * count. Arguments, content, titles and tokens are never logged; an error's message is the one sent on the wire.
 */
function logCall(log: McpCallLog, call: { tool: string; actorId: string; args: unknown; startedAt: number; error?: unknown }): void {
  const items = itemCount(call.args);
  const failure = call.error === undefined ? undefined : formatErrorPayload(call.error);
  const line = {
    mcpTool: call.tool,
    actorId: call.actorId,
    outcome: failure?.code ?? "ok",
    durationMs: Math.round(performance.now() - call.startedAt),
    ...(items === undefined ? {} : { items }),
    ...(failure === undefined ? {} : { errorMessage: failure.message }),
  };
  log.info(line, "mcp tool call");
}

export function isAllowedOrigin(originHeader: string | string[] | undefined, appOrigin: string): boolean {
  if (originHeader === undefined) return true;
  if (typeof originHeader !== "string") return false;
  try {
    return new URL(originHeader).origin === originHeader && originHeader === appOrigin;
  } catch {
    return false;
  }
}

export function buildWwwAuthenticate(appUrl: string, oauthError: McpHttpError["oauthError"]): string {
  const base = `Bearer resource_metadata="${appUrl.replace(/\/+$/, "")}/.well-known/oauth-protected-resource/mcp"`;
  return oauthError !== undefined ? `${base}, error="${oauthError}"` : base;
}

export function formatToolListEntry(tool: ToolDef<z.ZodType, z.ZodType>) {
  const description = MCP_TOOL_DESCRIPTIONS[tool.name] ?? tool.name;
  const annotations = MCP_TOOL_SCHEMAS[tool.name]?.annotations ?? { readOnlyHint: !tool.write };
  return {
    name: tool.name,
    description,
    inputSchema: JsonObjectSchema.parse(rootJsonSchema(tool.input)),
    outputSchema: JsonObjectSchema.parse(rootJsonSchema(tool.output)),
    annotations,
  };
}

export function buildMcpServer(
  tools: ReadonlyMap<string, ToolDef<z.ZodType, z.ZodType>>,
  env: ToolEnv,
  log: McpCallLog,
): Server {
  const server = new Server(
    { name: "qotion", version: "1.0.0" },
    { capabilities: { tools: {} }, instructions: MCP_SERVER_INSTRUCTIONS },
  );
  const listed = Array.from(tools.values(), formatToolListEntry);
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const startedAt = performance.now();
    const actorId = env.principal.userId;
    const args = request.params.arguments;
    const tool = tools.get(request.params.name);
    if (tool === undefined) {
      const error = new AppError("VALIDATION_FAILED", "Unknown tool");
      logCall(log, { tool: "(unknown)", actorId, args, startedAt, error });
      return toToolError(new AppError("VALIDATION_FAILED", `Unknown tool: ${request.params.name}`));
    }
    try {
      assertToolScope(env.principal, tool.write);
      const input = tool.input.parse(args ?? {});
      const output = tool.output.parse(await tool.run(env, input));
      logCall(log, { tool: tool.name, actorId, args, startedAt });
      return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: JsonRecord.parse(output) };
    } catch (err) {
      logCall(log, { tool: tool.name, actorId, args, startedAt, error: err });
      return toToolError(err);
    }
  });
  return server;
}
