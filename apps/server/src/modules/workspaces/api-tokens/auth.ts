import { API_TOKEN_PATTERN, type TokenScope, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { systemCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../access.ts";
import { findByHash, findNamesByIds, listActive, revokeToken, touchLastUsed } from "./repo.ts";
import { sha256Hex } from "./service.ts";

const TOUCH_INTERVAL_MS = 60_000;

export type ApiTokenAuthDeps = {
  db: Db;
  write: WriteDeps;
  now: () => Date;
  newId: () => string;
  workspaces: Pick<WorkspaceAccess, "accessFacts">;
};

export type VerifiedApiToken = {
  tokenId: string;
  userId: UserId;
  workspaceId: WorkspaceId;
  scope: TokenScope;
  createdAt: Date;
};

export type ApiTokenAuth = {
  verify(raw: string): Promise<VerifiedApiToken | null>;
  names(tokenIds: string[]): Promise<Map<string, string>>;
  onAccessChanged(event: { userId: UserId; workspaceId: WorkspaceId }): Promise<void>;
};

export function createApiTokenAuth(deps: ApiTokenAuthDeps): ApiTokenAuth {
  const conn = { orm: deps.db.orm };

  return {
    async verify(raw) {
      if (!API_TOKEN_PATTERN.test(raw)) return null;
      const row = await findByHash(conn, sha256Hex(raw));
      if (row === null || row.revokedAt !== null) return null;
      const currentNow = deps.now();
      if (row.expiresAt !== null && row.expiresAt.getTime() <= currentNow.getTime()) return null;
      if (row.lastUsedAt === null || currentNow.getTime() - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
        await touchLastUsed(conn, row.id, currentNow);
      }
      return {
        tokenId: row.id,
        userId: row.userId,
        workspaceId: row.workspaceId,
        scope: row.scope,
        createdAt: row.createdAt,
      };
    },

    async names(tokenIds) {
      return findNamesByIds(conn, tokenIds);
    },

    async onAccessChanged(event) {
      const facts = await deps.workspaces.accessFacts({ userId: event.userId, workspaceId: event.workspaceId });
      if (facts.membership !== null) return;
      const active = await listActive(scopedRead(deps.db.orm, event.workspaceId), event.userId);
      for (const token of active) {
        const at = deps.now();
        const ctx = systemCtx({ workspaceId: event.workspaceId, requestId: deps.newId(), now: at, newId: deps.newId });
        await withWrite(deps.write, ctx, {
          intent: { verb: "api_token.revoked", targetType: "api_token", targetId: token.id },
          run: async (_tx, s) => {
            const revoked = await revokeToken(s, { tokenId: token.id, userId: event.userId, revokedAt: at });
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
      }
    },
  };
}
