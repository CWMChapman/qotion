import crypto from "node:crypto";
import type { FastifyInstance, FastifyPluginAsync, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { AppError } from "../errors.ts";
import { isApiRequest, isDocsRequest } from "./path.ts";

declare module "fastify" {
  interface FastifyContextConfig {
    allowContentTypes?: readonly string[];
    /** A missing `Origin` passes (a present one must still equal the app origin). Per route, never per prefix. */
    allowMissingOrigin?: boolean;
  }
  interface FastifyInstance {
    /** The one origin browsers may use against this app (`new URL(APP_URL).origin`); set by `securityPlugin`. */
    tnAppOrigin: string;
  }
}

export interface SecurityOptions {
  appOrigin: string;
  webMode: "dev" | "prod" | "off";
  nodeEnv: "development" | "test" | "production";
  scriptHashes: readonly string[];
  hmr: { host: string; port: number } | null;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const SRC_ATTR_RE = /\bsrc\s*=/i;
const MUTATION_SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Extracts `'sha256-<base64>'` CSP tokens for every non-empty inline `<script>` tag.
 * External scripts (`src=...`) are skipped.
 */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(SCRIPT_RE)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (SRC_ATTR_RE.test(attrs) || body.length === 0) continue;
    const digest = crypto.createHash("sha256").update(body, "utf8").digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

/**
 * Browser `Origin` check for a WebSocket upgrade (the `/ws` and `/collab` routes): exactly the app's origin.
 * The header must be an origin as browsers write it (`scheme://host[:port]`, no path), so a look-alike host,
 * a URL that merely contains the app's URL, or a missing header is refused.
 */
export function assertUpgradeOrigin(req: {
  headers: { origin?: string | string[] | undefined };
  server: { tnAppOrigin?: string | undefined };
}): void {
  const origin = req.headers.origin;
  const appOrigin = req.server.tnAppOrigin;
  if (typeof origin !== "string" || appOrigin === undefined) throw new AppError("ORIGIN_REJECTED");
  let parsed: string;
  let expected: string;
  try {
    parsed = new URL(origin).origin;
    expected = new URL(appOrigin).origin;
  } catch {
    throw new AppError("ORIGIN_REJECTED");
  }
  if (parsed !== origin || parsed !== expected) throw new AppError("ORIGIN_REJECTED");
}

function isAllowedContentType(req: FastifyRequest): boolean {
  const raw = req.headers["content-type"];
  if (typeof raw !== "string") return false;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "application/json" || normalized.startsWith("application/json;")) return true;
  const allowed = req.routeOptions.config?.allowContentTypes;
  if (allowed === undefined) return false;
  return allowed.some((type) => {
    const target = type.trim().toLowerCase();
    return normalized === target || normalized.startsWith(`${target};`);
  });
}

function buildDocsCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function buildAppCsp(opts: SecurityOptions): string {
  if (opts.webMode === "off") return "frame-ancestors 'none'";
  const scriptSrc =
    opts.webMode === "prod" ? ["'self'", ...opts.scriptHashes].join(" ") : "'self' 'unsafe-inline'";
  const connectSrc =
    opts.webMode === "dev" && opts.hmr !== null
      ? `'self' ws://${opts.hmr.host}:${opts.hmr.port}`
      : "'self'";
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    `connect-src ${connectSrc}`,
    "font-src 'self' data:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

async function security(app: FastifyInstance, opts: SecurityOptions): Promise<void> {
  const docsCsp = buildDocsCsp();
  const appCsp = buildAppCsp(opts);
  // Whenever production, even an API-only (webMode off) deployment.
  const sendHsts = opts.nodeEnv === "production";
  // Read through the decorator, not the option: `startTestServer` rebinds it to the port-0 address.
  app.decorate("tnAppOrigin", opts.appOrigin);

  app.addHook("onRequest", async (req) => {
    if (MUTATION_SAFE_METHODS.has(req.method.toUpperCase())) return;
    if (!isApiRequest(req)) return;
    // Per-route opt-out (OAuth register/token): MCP clients send no Origin. A present Origin must still match.
    const optOut = req.routeOptions.config?.allowMissingOrigin === true;
    const origin = req.headers.origin;
    if (!(optOut && origin === undefined) && origin !== app.tnAppOrigin) throw new AppError("ORIGIN_REJECTED");
    if (!isAllowedContentType(req)) throw new AppError("UNSUPPORTED_MEDIA_TYPE");
  });

  app.addHook("onSend", async (req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    reply.header("Content-Security-Policy", isDocsRequest(req) ? docsCsp : appCsp);
    if (isApiRequest(req)) {
      reply.header("Cache-Control", "no-store");
      reply.header("Cross-Origin-Resource-Policy", "same-origin");
    }
    if (sendHsts) {
      reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
  });
}

// fastify-plugin: security hooks must apply to the root instance and every registered plugin.
export const securityPlugin: FastifyPluginAsync<SecurityOptions> = fp(security, {
  name: "tn-security",
});
