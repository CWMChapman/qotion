import type { McpAuthPort, McpPrincipal } from "./ports.ts";

export type McpOAuthBearerError = "invalid_token";

export class McpHttpError extends Error {
  readonly status: 401;
  readonly oauthError: McpOAuthBearerError | undefined;

  constructor(status: 401, oauthError?: McpOAuthBearerError) {
    super(oauthError ?? "UNAUTHENTICATED");
    this.name = "McpHttpError";
    this.status = status;
    this.oauthError = oauthError;
  }
}

export interface BearerRequest {
  headers: {
    authorization?: string | string[] | undefined;
  };
}

const PAT_PREFIX = "tn_pat_";
// tn_pat_ (7 chars) + base64url(32 bytes) unpadded (43 chars) = 50 chars.
const PAT_SHAPE = /^tn_pat_[A-Za-z0-9_-]{43}$/;

function extractBearerToken(req: BearerRequest): string {
  const raw = req.headers.authorization;
  if (typeof raw !== "string") throw new McpHttpError(401);
  const match = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  if (match === null || match[1] === undefined) throw new McpHttpError(401);
  return match[1];
}

/**
 * Authenticates an MCP HTTP request from `Authorization: Bearer <token>` only (cookies ignored).
 * `tn_pat_` tokens are shape-checked before any DB lookup.
 */
export async function authenticate(req: BearerRequest, port: McpAuthPort): Promise<McpPrincipal> {
  const token = extractBearerToken(req);
  if (token.startsWith(PAT_PREFIX)) {
    if (!PAT_SHAPE.test(token)) throw new McpHttpError(401, "invalid_token");
    const pat = await port.verifyApiToken(token);
    if (pat === null) throw new McpHttpError(401, "invalid_token");
    return {
      kind: "pat",
      userId: pat.userId,
      tokenId: pat.tokenId,
      clientId: `pat:${pat.tokenId}`,
      workspaceId: pat.workspaceId,
      scope: pat.scope,
      createdAt: pat.createdAt,
    };
  }
  const jwt = await port.verifyAccessToken(token);
  if (jwt === null) throw new McpHttpError(401, "invalid_token");
  return {
    kind: "oauth",
    userId: jwt.userId,
    clientId: jwt.clientId,
    consentId: jwt.consentId,
    scope: "read_write",
  };
}
