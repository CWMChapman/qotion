import { UserId } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { Db } from "../../db/client.ts";
import type { Auth } from "../../infra/auth/port.ts";
import type { Mailer, MemoryMailer } from "../../infra/mail/port.ts";
import type { MemoryPush, Push } from "../../infra/push/port.ts";
import { getUsersByIds } from "../../modules/identity/index.ts";
import type { ImportService, LoadFixture } from "../../modules/importer/index.ts";
import type { WorkspaceAccess, WorkspaceService } from "../../modules/workspaces/index.ts";
import { importTestRoute } from "./import.ts";
import { outboxRoutes } from "./outbox.ts";
import { seedRoutes, type ResolvedWorkspace, type SeedWorkspaces } from "./seed.ts";
import { signInRoutes } from "./sign-in.ts";

// The only entry the composition root imports, and only through a flag-guarded dynamic import
//: the prod bundle defines the flag false, so this module never ships.
export { ensureTestUser, testAuthPlugin } from "./sign-in.ts";

export interface TestRoutesOptions {
  auth: Auth;
  mailer: Mailer;
  push?: Push;
  appUrl: string;
  db: Db;
  workspaces: SeedWorkspaces & Pick<WorkspaceService, "get">;
  importer: ImportService;
  loadFixture: LoadFixture;
  access: Pick<WorkspaceAccess, "scopeCtxBySlug">;
  hasPendingInvite: (email: string) => Promise<boolean>;
}

/** A workspace's slug resolved to its id and its owner; test routes read it with plain SQL, as the seed acts as the owner. */
function resolveWorkspaceBySlug(db: Db): (slug: string) => Promise<ResolvedWorkspace | null> {
  return async (slug) => {
    const found = await db.pool.query<{ id: string; owner_id: string }>(
      `SELECT w.id, m.user_id AS owner_id
         FROM workspaces w
         JOIN workspace_members m ON m.workspace_id = w.id AND m.role = 'owner'
        WHERE w.slug = $1
        LIMIT 1`,
      [slug],
    );
    const row = found.rows[0];
    if (row === undefined) return null;
    const [owner] = await getUsersByIds(db, [UserId.parse(row.owner_id)]);
    return owner === undefined ? null : { workspaceId: row.id, owner };
  };
}

function isMemoryMailer(mailer: Mailer): mailer is MemoryMailer {
  return mailer.kind === "memory" && "sent" in mailer;
}

function isMemoryPush(push: Push | undefined): push is MemoryPush {
  return push !== undefined && "sent" in push;
}

/** Test-only routes, registered by `app.ts` under `/api/test`. The outbox exists only with the memory mailer (S2-13). */
export const testRoutes: FastifyPluginAsync<TestRoutesOptions> = async (app, opts) => {
  await app.register(
    signInRoutes({
      auth: opts.auth,
      appUrl: opts.appUrl,
      hasPendingInvite: opts.hasPendingInvite,
    }),
  );
  await app.register(seedRoutes, {
    workspaces: opts.workspaces,
    auth: opts.auth,
    resolveWorkspace: resolveWorkspaceBySlug(opts.db),
  });
  await app.register(importTestRoute, {
    importer: opts.importer,
    loadFixture: opts.loadFixture,
    access: opts.access,
    workspaces: opts.workspaces,
  });
  if (isMemoryMailer(opts.mailer)) {
    await app.register(outboxRoutes, {
      mailer: opts.mailer,
      appUrl: opts.appUrl,
      auth: opts.auth,
      hasPendingInvite: opts.hasPendingInvite,
      ...(isMemoryPush(opts.push) ? { push: opts.push } : {}),
    });
  }
};
