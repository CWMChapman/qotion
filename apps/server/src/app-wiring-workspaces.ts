import type { UserId } from "@tn/core/contracts";
import type { AppDeps, Ports } from "./app-wiring-ports.ts";
import type { Db } from "./db/client.ts";
import type { WriteDeps } from "./db/withWrite.ts";
import type { Env } from "./env.ts";
import { newId, systemClock } from "./ids.ts";
import { createBlobStore } from "./infra/blob/index.ts";
import { createSafeFetch } from "./infra/fetch/safe.ts";
import { createExternalRefsPort, createPagesPort } from "./modules/content/index.ts";
import { createFileIngest } from "./modules/files/index.ts";
import { getUsersByIds } from "./modules/identity/index.ts";
import { createImportService, type ImportService } from "./modules/importer/index.ts";
import {
  listMemberIds,
  createWorkspaceAccess, createWorkspaceHooks, createWorkspaceService, ensurePersonalWorkspace,
  type PersonalWorkspaceDeps, type WorkspaceAccess, type WorkspaceService,
} from "./modules/workspaces/index.ts";

// Wiring for the workspaces and importer module groups (used by `buildApp` and the CLI).

/** Takes a logger, not the app, so the importer CLI composes the same workspace services without Fastify. */
export function composeWorkspaces(deps: Pick<AppDeps, "db">, log: { error: (obj: object, msg: string) => void }, ports: Pick<Ports, "jobs" | "bus" | "auth">) {
  const { db } = deps;
  const write: WriteDeps = { pool: db.pool, jobs: ports.jobs, bus: ports.bus, newId, afterActivity: [] };
  const personal: PersonalWorkspaceDeps = { orm: db.orm, write, newId, clock: systemClock };
  const reportError = (err: unknown): void => log.error({ err }, "workspace hook failed");
  const hooks = createWorkspaceHooks({
    // A failure here must not fail sign-in: the user row is committed and `GET /workspaces` repairs it.
    ensurePersonalWorkspace: async (user) => {
      try {
        return await ensurePersonalWorkspace(personal, user);
      } catch (err) {
        reportError(err);
        return null;
      }
    },
    reportError,
  });
  const users = { getUsersByIds: (ids: UserId[], on?: Pick<Db, "orm">) => getUsersByIds(on ?? db, ids) };
  const service = createWorkspaceService({ ...personal, pool: db.pool, hooks, users });
  ports.auth.onUserCreated(hooks.onUserCreated);
  // `hooks` is returned so a later module subscribes (`hooks.onAccessChanged`) without editing this function.
  return { service, hooks, write, access: createWorkspaceAccess({ orm: db.orm }) };
}

export interface Services {
  access: WorkspaceAccess;
  workspaces: WorkspaceService;
  importer: ImportService;
}

export type ServicesDeps = {
  env: Env;
  db: Db;
  write: WriteDeps;
  access: WorkspaceAccess;
  workspaces: WorkspaceService;
  content: Parameters<typeof createImportService>[0]["content"];
  comments: NonNullable<Parameters<typeof createImportService>[0]["comments"]>;
};

/** The importer and the services it needs, composed once for `buildApp` and the CLI. */
export function createServices(deps: ServicesDeps): Services {
  const { env, db, write, access, content } = deps;
  const pages = createPagesPort(db);
  const files = createFileIngest({ db, write, blob: createBlobStore(env), pages, access, env, now: systemClock.now, newId });
  const importer = createImportService({
    content,
    comments: deps.comments,
    pages,
    externalRefs: createExternalRefsPort(db),
    files,
    fetch: createSafeFetch({ userAgent: "Qotion-importer" }),
    access,
    members: async (workspaceId) => {
      const users = await getUsersByIds(db, await listMemberIds(db, workspaceId));
      return users.map(({ id, name, email }) => ({ id, name, email }));
    },
    now: systemClock.now,
    newId,
  });
  return { access, workspaces: deps.workspaces, importer };
}
