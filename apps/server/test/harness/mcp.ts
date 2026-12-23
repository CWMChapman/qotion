import type { TokenScope, WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../src/db/client.ts";
import type { ServiceCtx } from "../../src/db/ctx.ts";
import type { WriteDeps } from "../../src/db/withWrite.ts";
import { AppError } from "../../src/errors.ts";
import { newId } from "../../src/ids.ts";
import type { Bus } from "../../src/infra/bus/port.ts";
import type { Fetch } from "../../src/infra/fetch/port.ts";
import type { Jobs } from "../../src/infra/jobs/port.ts";
import type { McpPrincipal, McpServices } from "../../src/mcp/ports.ts";
import { createMcpServices } from "../../src/mcp/services.ts";
import type { ToolEnv } from "../../src/mcp/tool.ts";
import {
  createCollab,
  createCollectionService,
  createDocWriter,
  createPagesPort,
  createPageMarkdown,
  createPageService,
  createPropertyService,
  createRowService,
  createViewService,
  locate,
  searchPages,
} from "../../src/modules/content/index.ts";
import { createRemoteStores } from "../../src/modules/files/index.ts";
import { getUsersByIds } from "../../src/modules/identity/index.ts";
import { seedUser } from "../../src/modules/identity/test-helpers.ts";
import { createSearchService } from "../../src/modules/search/index.ts";
import {
  createMemberDirectory,
  createTeamGate,
  createTeamMembershipService,
  createTeamService,
  createWorkspaceAccess,
  createWorkspaceHooks,
  createWorkspaceService,
  ensurePersonalWorkspace,
  type WorkspaceAccess,
} from "../../src/modules/workspaces/index.ts";
import { seedWorkspace } from "../../src/modules/workspaces/test-helpers.ts";
import { createMemoryBlobStore } from "./blob.ts";
import { FIXED_NOW } from "./clock.ts";
import { getTestDb } from "./db.ts";

const noopJobs: Jobs = {
  enqueue: async () => undefined,
  register: async () => undefined,
  schedule: async () => undefined,
  start: async () => undefined,
  stop: async () => undefined,
};

const noopBus: Bus = {
  publish: () => undefined,
  subscribe: () => () => undefined,
  close: async () => undefined,
};

const collabAuthStub = {
  resolveSession: async () => {
    throw new AppError("UNAUTHENTICATED");
  },
  validSessionIds: async () => new Set<string>(),
};

const now = () => FIXED_NOW;

function buildServices(db: Db, access: WorkspaceAccess, fetch?: Fetch) {
  const write: WriteDeps = { pool: db.pool, jobs: noopJobs, bus: noopBus, newId, afterActivity: [] };
  const personal = { orm: db.orm, write, newId, clock: { now } };
  const hooks = createWorkspaceHooks({
    ensurePersonalWorkspace: (u) => ensurePersonalWorkspace(personal, u),
    reportError: () => undefined,
  });
  const workspaces = createWorkspaceService({
    ...personal,
    pool: db.pool,
    hooks,
    users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
  });
  const directory = createMemberDirectory({
    db: { orm: db.orm },
    access,
    getUsersByIds: (ids) => getUsersByIds(db, ids),
  });
  const search = createSearchService({ db: { orm: db.orm }, access, searchPages });
  const pagesPort = createPagesPort(db);
  const pages = createPageService({
    write,
    db: { orm: db.orm },
    access,
    pagesPort,
    now,
    newId,
    hooks: { emitPagesAccessChanged: async () => undefined, emitPageRestored: async () => undefined },
  });
  const collab = createCollab({
    db,
    auth: collabAuthStub,
    access,
    pagesPort,
    jobs: noopJobs,
    env: { realtimeMaxSocketsPerUser: 10 },
    now,
  });
  const getUsers = { getUsersByIds: (ids: Parameters<typeof getUsersByIds>[1]) => getUsersByIds(db, ids) };
  const teamHooks = {
    emitAccessChanged: async () => undefined,
    runTeamDeleting: async () => [],
    emitTeamDeleted: async () => undefined,
  };
  const services = createMcpServices({
    newId,
    teams: createTeamService({ orm: db.orm, write, access, hooks: teamHooks, log: { error: () => undefined }, newId }),
    teamMembership: createTeamMembershipService({ orm: db.orm, write, gate: createTeamGate(access), hooks: teamHooks, users: getUsers }),
    workspaces,
    directory,
    search,
    pages,
    pageMarkdown: createPageMarkdown({ db: { orm: db.orm }, pages }),
    collections: createCollectionService({
      write,
      db: { orm: db.orm },
      access,
      pagesPort,
      now,
      newId,
      inlineDbUnclaimedSeconds: 60,
    }),
    rows: createRowService({ write, db: { orm: db.orm }, access, now, newId }),
    properties: createPropertyService({ write, db: { orm: db.orm }, access, pagesPort, now, newId }),
    views: createViewService({ write, db: { orm: db.orm }, access, pagesPort, now, newId }),
    docWriter: createDocWriter({ write, hocuspocus: collab.hocuspocus, access, pagesPort, now }),
    ...(fetch === undefined ? {} : remoteStores({ db, write, access, fetch })),
  });
  return { services, collab };
}

/** Agent images and attachments by URL through `fetch` (a fake in tests), stored in an in-memory blob store. */
function remoteStores(o: { db: Db; write: WriteDeps; access: WorkspaceAccess; fetch: Fetch }) {
  const pages = createPagesPort(o.db);
  const deps = { db: o.db, write: o.write, blob: createMemoryBlobStore(), pages, access: o.access, now, newId, fetch: o.fetch };
  const stores = createRemoteStores({ ...deps, env: { filesMaxBytes: 1_000_000 } });
  return { remoteImages: { store: stores.image.store }, remoteFiles: { store: stores.file.store } };
}

function buildToolEnv(deps: {
  db: Db;
  access: WorkspaceAccess;
  services: McpServices;
  principal: McpPrincipal;
  defaultWorkspaceId: WorkspaceId;
}): ToolEnv {
  const { db, access, services, principal, defaultWorkspaceId } = deps;

  async function ctxFor(workspaceId: WorkspaceId | undefined): Promise<ServiceCtx> {
    const target = workspaceId ?? defaultWorkspaceId;
    const facts = await access.accessFacts({ userId: principal.userId, workspaceId: target });
    if (facts.membership === null) throw new AppError("NOT_FOUND");
    return {
      actor: { kind: "agent", userId: principal.userId, clientId: principal.clientId, scope: principal.scope },
      accountIndex: null,
      sessionId: null,
      workspaceId: target,
      requestId: newId(),
      clientMutationId: newId(),
      now: FIXED_NOW,
    };
  }

  async function resolve(id: string) {
    const located = await locate(db.orm, id);
    if (located === null) throw new AppError("NOT_FOUND");
    const ctx = await ctxFor(located.workspaceId);
    return { ctx, located };
  }

  async function resolveIn(ctx: ServiceCtx, id: string) {
    const located = await locate(db.orm, id);
    if (located === null) throw new AppError("NOT_FOUND");
    if (located.workspaceId !== ctx.workspaceId) throw new AppError("FORBIDDEN");
    return located;
  }

  return {
    services,
    principal,
    resolve,
    resolveIn,
    ctxFor,
    grantedWorkspaceIds: async () => [defaultWorkspaceId],
    appUrl: "http://127.0.0.1:4413",
    now,
    newId,
    zone: "UTC",
  };
}

/**
 * Seeds a user + workspace and composes real module services behind `McpServices` for integration tests.
 * Uses simplified `resolve` / `resolveIn` / `ctxFor` (locate + membership check; grant checks are covered by the OAuth tests).
 */
export async function createMcpTestEnv(opts: { scope?: TokenScope; fetch?: Fetch } = {}) {
  const scope = opts.scope ?? "read_write";
  const db = getTestDb();
  const user = await seedUser(db, {
    email: `mcp-${newId().replaceAll("-", "").slice(-12)}@example.test`,
    name: "MCP Tester",
  });
  const ws = await seedWorkspace(db, { owner: user });
  const access = createWorkspaceAccess({ orm: db.orm });
  const { services, collab } = buildServices(db, access, opts.fetch);
  const principal: McpPrincipal = {
    kind: "pat",
    userId: user.id,
    tokenId: "test-token",
    clientId: "pat:test-token",
    workspaceId: ws.workspaceId,
    scope,
    createdAt: new Date(),
  };
  const env = buildToolEnv({ db, access, services, principal, defaultWorkspaceId: ws.workspaceId });

  return {
    env,
    user,
    workspace: { id: ws.workspaceId, slug: ws.slug, name: "Test workspace" },
    teamId: ws.teamId,
    clientId: principal.clientId,
    db,
    close: async () => {
      collab.hocuspocus.closeConnections();
    },
  };
}
