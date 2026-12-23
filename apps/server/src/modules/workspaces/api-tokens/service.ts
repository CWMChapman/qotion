import { createHash, randomBytes as nodeRandomBytes } from "node:crypto";
import {
  ApiTokenInfo,
  type ApiTokenList,
  type CreateApiTokenRequest,
  type CreateApiTokenResponse,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../access.ts";
import { op, type Op } from "../op.ts";
import {
  countActive,
  findTokenById,
  insertToken,
  listActive,
  revokeToken,
  type ApiTokenRow,
} from "./repo.ts";

const TOKEN_PREFIX = "tn_pat_";
const TOKEN_RANDOM_BYTES = 32;
const TOKEN_PREFIX_LEN = 12;
const MAX_ACTIVE_TOKENS = 20;

export type ApiTokenServiceDeps = {
  db: Db;
  write: WriteDeps;
  access: Pick<WorkspaceAccess, "accessFacts">;
  now: () => Date;
  newId: () => string;
  randomBytes?: (size: number) => Uint8Array;
};

export type ApiTokenService = {
  create: Op<CreateApiTokenRequest, CreateApiTokenResponse>;
  list: Op<undefined, ApiTokenList>;
  revoke: Op<{ tokenId: string }, void>;
};

export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function toApiTokenInfo(row: ApiTokenRow): ApiTokenInfo {
  return ApiTokenInfo.parse({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt === null ? null : row.lastUsedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  });
}

function parseExpiresAt(raw: string | undefined, now: Date): Date | null {
  if (raw === undefined) return null;
  const expiresAt = new Date(raw);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
    throw new AppError("VALIDATION_FAILED", "expiresAt must be in the future");
  }
  const maxExpiresAt = new Date(now.getTime());
  maxExpiresAt.setUTCFullYear(maxExpiresAt.getUTCFullYear() + 1);
  if (expiresAt.getTime() > maxExpiresAt.getTime()) {
    throw new AppError("VALIDATION_FAILED", "expiresAt must be within one year");
  }
  return expiresAt;
}

function mintToken(rand: (size: number) => Uint8Array): { raw: string; prefix: string; tokenHash: string } {
  const raw = TOKEN_PREFIX + Buffer.from(rand(TOKEN_RANDOM_BYTES)).toString("base64url");
  return { raw, prefix: raw.slice(0, TOKEN_PREFIX_LEN), tokenHash: sha256Hex(raw) };
}

async function runCreateToken(
  ctx: ServiceCtx,
  input: CreateApiTokenRequest,
  deps: { write: WriteDeps; newId: () => string; rand: (size: number) => Uint8Array },
): Promise<CreateApiTokenResponse> {
  const { userId } = subjectOf(ctx);
  const expiresAt = parseExpiresAt(input.expiresAt, ctx.now);
  return withWrite<CreateApiTokenResponse>(deps.write, ctx, {
    intent: { verb: "api_token.created", targetType: "api_token" },
    run: async (_tx, s) => {
      if ((await countActive(s, userId)) >= MAX_ACTIVE_TOKENS) {
        throw new AppError("VALIDATION_FAILED", "Maximum of 20 active API tokens per workspace reached", {
          reason: "TOKEN_LIMIT",
        });
      }
      const id = deps.newId();
      const { raw, prefix, tokenHash } = mintToken(deps.rand);
      const row = await insertToken(s, {
        id,
        userId,
        name: input.name,
        prefix,
        tokenHash,
        scope: input.scope,
        expiresAt,
        createdAt: ctx.now,
      });
      return {
        result: { token: raw, info: toApiTokenInfo(row) },
        activity: {
          verb: "api_token.created",
          targetType: "api_token",
          targetId: id,
          diff: { v: 1, tokenId: id, name: row.name, scope: row.scope },
        },
      };
    },
    replay: async (_tx, s, prior) => {
      const row = await findTokenById(s, prior.targetId);
      if (row === null) throw new AppError("NOT_FOUND");
      return { token: null, info: toApiTokenInfo(row) };
    },
  });
}

export function createApiTokenService(deps: ApiTokenServiceDeps): ApiTokenService {
  const rand = deps.randomBytes ?? nodeRandomBytes;
  const facts = (ctx: ServiceCtx) => deps.access.accessFacts(subjectOf(ctx));

  const create = op("workspace.manage_tokens", facts, (ctx, input: CreateApiTokenRequest) =>
    runCreateToken(ctx, input, { write: deps.write, newId: deps.newId, rand }),
  );

  const list = op("workspace.manage_tokens", facts, async (ctx) => {
    const { userId } = subjectOf(ctx);
    const rows = await listActive(scopedRead(deps.db.orm, ctx.workspaceId), userId);
    return { items: rows.map(toApiTokenInfo) };
  });

  const revoke = op("workspace.manage_tokens", facts, async (ctx, input: { tokenId: string }) => {
    const { userId } = subjectOf(ctx);
    await withWrite(deps.write, ctx, {
      intent: { verb: "api_token.revoked", targetType: "api_token", targetId: input.tokenId },
      run: async (_tx, s) => {
        const revoked = await revokeToken(s, { tokenId: input.tokenId, userId, revokedAt: ctx.now });
        if (revoked === null) throw new AppError("NOT_FOUND");
        return {
          result: undefined,
          activity: {
            verb: "api_token.revoked",
            targetType: "api_token",
            targetId: revoked.id,
            diff: { v: 1, tokenId: revoked.id, name: revoked.name, scope: revoked.scope },
          },
        };
      },
      replay: async () => undefined,
    });
  });

  return { create, list, revoke };
}
