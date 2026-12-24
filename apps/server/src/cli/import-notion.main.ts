import { UserId } from "@tn/core/contracts";
import { composeWorkspaces, createServices, type Ports, type Services } from "../app.ts";
import { createDb, type Db } from "../db/client.ts";
import type { ActorCtx } from "../db/ctx.ts";
import { migrationsCurrent } from "../db/migration-status.ts";
import { loadEnv, type Env } from "../env.ts";
import { AppError } from "../errors.ts";
import { newId, systemClock } from "../ids.ts";
import { createInProcessBus } from "../infra/bus/inprocess.ts";
import { createPgNotifyBus } from "../infra/bus/pg-notify.ts";
import { createPgBossJobs } from "../infra/jobs/pgboss.ts";
import { createSafeFetch } from "../infra/fetch/safe.ts";
import {
  createCollab,
  createCollectionService,
  createDocWriter,
  createPropertyService,
  createRowService,
  createViewService,
  createPagesPort,
  createPageService,
  createPagesHooks,
  createFlushedDocReader,
} from "../modules/content/index.ts";
import { createCommentsService, createMentionHooks } from "../modules/comments/index.ts";
import { createAuth, findUserByEmail, getUsersByIds } from "../modules/identity/index.ts";
import { createNotionApiSource, createNotionCommentSource, loadFixtureExport } from "../modules/importer/index.ts";
import { runImportCli, type ImportCliDeps, type ResolvedImportTarget } from "./import-notion.ts";

export interface ImportMainDeps {
  env: Env;
  db: Db;
  /** Replace a port (tests). Defaults are the production ones, chosen from `env` like `buildApp`. */
  ports?: Partial<Pick<Ports, "jobs" | "bus" | "auth">>;
  out?: ImportCliDeps["out"];
}

const consoleOut: ImportCliDeps["out"] = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

function cliLog(): { error: (obj: unknown, msg: string) => void } {
  return { error: (obj, msg) => process.stderr.write(`${msg} ${JSON.stringify(obj)}\n`) };
}

function createCliPorts(env: Env, db: Db, given: ImportMainDeps["ports"] = {}): Pick<Ports, "jobs" | "bus" | "auth"> {
  return {
    jobs: given.jobs ?? createPgBossJobs({ pool: db.pool, connectionString: env.databaseUrl, workers: false }),
    bus:
      given.bus ??
      (env.bus === "pg"
        ? createPgNotifyBus({ pool: db.pool, logger: { error: (obj, msg) => cliLog().error(obj, msg) } })
        : createInProcessBus()),
    auth:
      given.auth ??
      createAuth({
        db,
        appUrl: env.appUrl,
        secret: env.betterAuthSecret,
        isProduction: env.nodeEnv === "production",
        google: env.google,
        oidc: env.oidc,
        signupMode: env.signupMode,
        newId,
        extraPlugins: [],
        testAuth: false,
        oauth: { enabled: true },
      }),
  };
}

type CliServices = { services: Services; db: Db; env: Env; startJobs: () => Promise<void>; close: () => Promise<void> };

/** The same services `buildApp` composes (`createServices`), over a headless collab writer and no Fastify instance. */
function composeCliServices(deps: ImportMainDeps): CliServices {
  const { env, db } = deps;
  const ports = createCliPorts(env, db, deps.ports);
  const { service, write, access } = composeWorkspaces({ db }, cliLog(), ports);
  const pagesPort = createPagesPort(db);
  const now = (): Date => systemClock.now();
  const collab = createCollab({ db, auth: ports.auth, access, pagesPort, jobs: ports.jobs, env, now });
  const content = {
    collections: createCollectionService({
      write,
      db,
      access,
      pagesPort,
      now,
      newId,
      inlineDbUnclaimedSeconds: env.inlineDbUnclaimedSeconds,
    }),
    properties: createPropertyService({ write, db, access, pagesPort, now, newId }),
    rows: createRowService({ write, db, access, now, newId }),
    views: createViewService({ write, db, access, pagesPort, now, newId }),
    docs: createDocWriter({ write, hocuspocus: collab.hocuspocus, access, pagesPort, now }),
    pages: createPageService({ write, db, access, pagesPort, now, newId, hooks: createPagesHooks({ reportError: (err) => cliLog().error({ err }, "pages hook failed") }) }),
  };
  const comments = createCommentsService({
    write,
    db,
    pages: pagesPort,
    docs: createFlushedDocReader({ db, hocuspocus: collab.hocuspocus }),
    workspaces: access,
    getUsersByIds: (d, ids) => getUsersByIds({ ...db, orm: d.orm }, [...ids]),
    mentionHooks: createMentionHooks(),
    now,
    newId,
  });
  const services = createServices({ env, db, write, access, workspaces: service, content, comments });
  return {
    services,
    db,
    env,
    startJobs: () => (deps.ports?.jobs === undefined ? ports.jobs.start() : Promise.resolve()),
    close: async () => {
      await collab.stop();
      if (deps.ports?.jobs === undefined) await ports.jobs.stop();
      if (deps.ports?.bus === undefined) await ports.bus.close();
    },
  };
}

function actorCtxOf(userId: UserId): ActorCtx {
  return {
    actor: { kind: "user", userId },
    accountIndex: null,
    sessionId: null,
    requestId: newId(),
    clientMutationId: newId(),
    now: systemClock.now(),
  };
}

async function workspaceOwnerId(db: Db, slug: string): Promise<UserId> {
  const found = await db.pool.query<{ user_id: string }>(
    `SELECT m.user_id
       FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id AND m.role = 'owner'
      WHERE w.slug = $1
      ORDER BY m.created_at
      LIMIT 1`,
    [slug],
  );
  const row = found.rows[0];
  if (row === undefined) throw new AppError("NOT_FOUND", `Workspace "${slug}" not found`);
  return UserId.parse(row.user_id);
}

/** `--as` user (default: the workspace owner), scoped to the workspace by slug; a non-member is `NOT_FOUND`. */
function resolveTargetOf(c: CliServices): ImportCliDeps["resolveTarget"] {
  return async (slug, teamName, asEmail): Promise<ResolvedImportTarget> => {
    let userId: UserId;
    if (asEmail === undefined) {
      userId = await workspaceOwnerId(c.db, slug);
    } else {
      const found = await findUserByEmail(c.db, asEmail);
      if (found === null) throw new AppError("NOT_FOUND", `User "${asEmail}" not found`);
      userId = found.id;
    }
    const ctx = await c.services.access.scopeCtxBySlug(actorCtxOf(userId), slug);
    const detail = await c.services.workspaces.get(ctx, undefined);
    const team = detail.teams.find((t) => t.name === teamName);
    if (team === undefined) throw new AppError("NOT_FOUND", `Team "${teamName}" not found`);
    return { ctx, workspaceId: ctx.workspaceId, teamId: team.id };
  };
}

function cliDeps(c: CliServices, out: ImportCliDeps["out"]): ImportCliDeps {
  return {
    loadFixture: loadFixtureExport,
    loadApi: ({ token, databaseId }) =>
      createNotionApiSource({
        fetch: createSafeFetch({ userAgent: "Qotion-importer" }),
        token,
        apiBase: `${c.env.notionApiBase}/v1`,
        warn: (message) => out.stderr(message),
      }).load(databaseId),
    commentSource: ({ token }) =>
      createNotionCommentSource({
        fetch: createSafeFetch({ userAgent: "Qotion-importer" }),
        token,
        apiBase: `${c.env.notionApiBase}/v1`,
      }),
    importer: c.services.importer,
    resolveTarget: resolveTargetOf(c),
    env: { nodeEnv: c.env.nodeEnv, ...(c.env.notionToken === null ? {} : { notionToken: c.env.notionToken }) },
    out,
  };
}

/** Runs one import from the command line and returns the exit code; the caller owns `db` and closes it. */
export async function main(argv: readonly string[], deps: ImportMainDeps): Promise<number> {
  const out = deps.out ?? consoleOut;
  if (!(await migrationsCurrent(deps.db.pool))) {
    out.stderr("The database is not at the migration head of this build; start the server once (it migrates) and retry.");
    return 1;
  }
  const composed = composeCliServices(deps);
  try {
    // Opens the job queue connection so writes can enqueue their follow-up jobs; the server's workers run them.
    await composed.startJobs();
    return await runImportCli(argv, cliDeps(composed, out));
  } finally {
    await composed.close();
  }
}

async function run(): Promise<void> {
  const env = loadEnv();
  const db = createDb(env);
  try {
    process.exitCode = await main(process.argv.slice(2), { env, db });
  } finally {
    await db.close();
  }
}

if (import.meta.main) {
  run().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
