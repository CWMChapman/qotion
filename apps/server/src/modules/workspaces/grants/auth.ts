import type { ConsentId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import type { OAuthOps } from "./oauth-ops.ts";
import { activeConsentId, grantedWorkspaces, memberSince, revokeForMember, MAX_GRANT_AGE_MS } from "./repo.ts";

export type GrantAuthDeps = {
  db: Pick<Db, "orm">;
  oauth?: OAuthOps;
  now: () => Date;
};

/** Auth-time grant lookups and access-loss revocation (not an op-guarded service). */
export function createGrantAuth(deps: GrantAuthDeps) {
  return {
    async activeConsentId(userId: UserId, clientId: string): Promise<ConsentId | null> {
      const active = await activeConsentId(deps.db, { userId, clientId });
      if (active === null) return null;
      if (deps.now().getTime() - active.createdAt.getTime() > MAX_GRANT_AGE_MS) return null;
      return active.consentId;
    },

    async grantedWorkspaces(input: {
      consentId: ConsentId;
      userId: UserId;
      clientId: string;
    }): Promise<Array<{ workspaceId: WorkspaceId; createdAt: Date }>> {
      return grantedWorkspaces(deps.db, input);
    },

    async memberSince(userId: UserId, workspaceId: WorkspaceId): Promise<Date | null> {
      return memberSince(deps.db, userId, workspaceId);
    },

    async onAccessChanged(userId: UserId, workspaceId: WorkspaceId): Promise<void> {
      const since = await memberSince(deps.db, userId, workspaceId);
      if (since !== null) return;
      await revokeForMember(deps.db, { userId, workspaceId, now: deps.now() });
    },
  };
}

export type GrantAuth = ReturnType<typeof createGrantAuth>;
