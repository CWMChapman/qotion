import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";

// Dynamic client registration allowlist.

const FORBIDDEN_DCR_FIELDS = [
  "jwks_uri", "jwks", "sector_identifier_uri", "logo_uri",
  "client_uri", "policy_uri", "tos_uri", "initiate_login_uri", "request_uris",
] as const;

const ALLOWED_GRANT_TYPES = new Set(["authorization_code", "refresh_token"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const RawObjectSchema = z.record(z.string(), z.unknown());

function badDcr(error: "invalid_client_metadata" | "invalid_redirect_uri", description: string): never {
  throw new APIError("BAD_REQUEST", { error, error_description: description });
}

function isDisallowedNameChar(code: number): boolean {
  if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  if (code >= 0x200b && code <= 0x200f) return true;
  if (code >= 0x202a && code <= 0x202e) return true;
  if (code >= 0x2066 && code <= 0x2069) return true;
  return code === 0xfeff;
}

function stripControlAndBidi(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0);
    if (code !== undefined && !isDisallowedNameChar(code)) out += ch;
  }
  return out;
}

function isAllowedRedirectUri(raw: string): boolean {
  if (raw.length === 0 || raw.includes("*") || raw.includes("#")) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return parsed.hostname.length > 0;
  if (parsed.protocol === "http:") return LOOPBACK_HOSTS.has(parsed.hostname);
  return false;
}

function validateGrantTypes(grants: unknown): void {
  if (grants === undefined) return;
  if (!Array.isArray(grants) || grants.length === 0) {
    badDcr("invalid_client_metadata", "unsupported grant_types");
  }
  for (const g of grants) {
    if (typeof g !== "string" || !ALLOWED_GRANT_TYPES.has(g)) {
      badDcr("invalid_client_metadata", "unsupported grant_types");
    }
  }
}

function validateDcrFields(body: Record<string, unknown>): void {
  const authMethod = body["token_endpoint_auth_method"];
  if (authMethod !== undefined && authMethod !== "none") {
    badDcr("invalid_client_metadata", "only public clients are supported");
  }
  for (const field of FORBIDDEN_DCR_FIELDS) {
    if (field in body && body[field] !== undefined) badDcr("invalid_client_metadata", `${field} is not allowed`);
  }
  validateGrantTypes(body["grant_types"]);
  const responses = body["response_types"];
  if (responses !== undefined && (!Array.isArray(responses) || responses.length !== 1 || responses[0] !== "code")) {
    badDcr("invalid_client_metadata", "response_types must be [\"code\"]");
  }
}

function validateDcrRedirectUris(rawUris: unknown): void {
  if (!Array.isArray(rawUris) || rawUris.length === 0) {
    badDcr("invalid_redirect_uri", "redirect_uris must be a non-empty array");
  }
  for (const uri of rawUris) {
    if (typeof uri !== "string" || !isAllowedRedirectUri(uri)) {
      badDcr("invalid_redirect_uri", "redirect_uri must be https or loopback http without wildcard or fragment");
    }
  }
}

function sanitizeClientName(rawName: unknown): string | undefined {
  if (rawName === undefined) return undefined;
  if (typeof rawName !== "string") badDcr("invalid_client_metadata", "client_name must be a string");
  const cleaned = stripControlAndBidi(rawName);
  if (cleaned.length < 1 || cleaned.length > 64) {
    badDcr("invalid_client_metadata", "client_name must be 1..64 characters");
  }
  return cleaned;
}

/** Better Auth `hooks.before` middleware enforcing the DCR allowlist. */
export function dcrBeforeHook() {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path !== "/oauth2/register") return;
    const parsed = RawObjectSchema.safeParse(ctx.body);
    if (!parsed.success) badDcr("invalid_client_metadata", "invalid registration body");
    const body = parsed.data;
    validateDcrFields(body);
    validateDcrRedirectUris(body["redirect_uris"]);
    const cleanedName = sanitizeClientName(body["client_name"]);
    return {
      context: {
        body: {
          ...body,
          ...(cleanedName !== undefined ? { client_name: cleanedName } : {}),
          token_endpoint_auth_method: "none",
          ...(body["grant_types"] === undefined ? { grant_types: ["authorization_code", "refresh_token"] } : {}),
        },
      },
    };
  });
}
