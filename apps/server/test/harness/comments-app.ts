import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROTOCOL, type PageId, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import { buildApp } from "../../src/app.ts";
import { createDb, type Db } from "../../src/db/client.ts";
import { loadEnv } from "../../src/env.ts";
import { DEFAULT_WEB_ROOT } from "../../src/http/web.ts";
import { systemClock } from "../../src/ids.ts";
import type { AuthUser } from "../../src/infra/auth/port.ts";
import { createPgBossJobs } from "../../src/infra/jobs/pgboss.ts";
import type { Jobs } from "../../src/infra/jobs/port.ts";
import { createMemoryMailer } from "../../src/infra/mail/memory.ts";
import type { MemoryMailer } from "../../src/infra/mail/port.ts";
import { createMemoryPush } from "../../src/infra/push/memory.ts";
import type { MemoryPush } from "../../src/infra/push/port.ts";
import { seedUser } from "../../src/modules/identity/test-helpers.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../src/modules/workspaces/test-helpers.ts";
import { createFakeAuth } from "./fake-auth.ts";
import { runQueuedJobs } from "./jobs.ts";

/** The jobs a comment mention flows through: fan-out, then push and email per notification row. */
export const NOTIFY_JOBS = ["notify-activity", "notify-mentions", "notify-push", "notify-email"] as const;

export const uniq = (): string => randomUUID().replaceAll("-", "").slice(-10);

export type Person = { id: UserId; user: AuthUser; email: string; cookie: string; headers: Record<string, string> };

export type World = {
  workspaceId: WorkspaceId;
  openTeamId: TeamId;
  privateTeamId: TeamId;
  owner: Person;
  member: Person;
};

export type Reply = { status: number; data: unknown };

export type TestSocket = {
  messages: Record<string, unknown>[];
  /** Resolves with the first message (already received or arriving later) the predicate accepts. */
  waitFor(accept: (msg: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>;
  close: () => void;
};

export interface Requester {
  get(url: string): Promise<Reply>;
  post(url: string, body: unknown): Promise<Reply>;
  put(url: string, body: unknown, headers?: Record<string, string>): Promise<Reply>;
  patch(url: string, body: unknown): Promise<Reply>;
  /** Sends `{}` as the body: a JSON content type with no body is a 400. */
  del(url: string, body?: unknown): Promise<Reply>;
}

export interface CommentsApp {
  app: FastifyInstance;
  db: Db;
  jobs: Jobs;
  mailer: MemoryMailer;
  push: MemoryPush;
  origin: string;
  /** A workspace with an owner (both teams) and a member (open team only). */
  seedWorld(): Promise<World>;
  createPage(who: Person, w: World, teamId: TeamId): Promise<PageId>;
  /** HTTP verbs as `who`, through `app.inject()`; writes always send a JSON content type. */
  as(who: Person): Requester;
  runNotifyJobs(): Promise<number>;
  /** A `/ws` connection of `who` in the workspace; resolves once caught up and collects every later message. */
  openSocket(who: Person, workspaceId: WorkspaceId): Promise<TestSocket>;
  close(): Promise<void>;
}

/** The real composition root over real Postgres, with fake auth, an isolated pg-boss schema and memory mail and push. */
export async function startCommentsApp(): Promise<CommentsApp> {
  const schema = `m8_app_${uniq()}`;
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-comments-app-"));
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: loadEnv().databaseUrl,
    LOG_LEVEL: "warn",
    WEB_MODE: "off",
    API_DOCS: "off",
    STORAGE: `local:${storageDir}`,
  });
  const db = createDb({ databaseUrl: env.databaseUrl, dbPoolSize: 5 });
  const auth = createFakeAuth();
  const mailer = createMemoryMailer(systemClock);
  const push = createMemoryPush(systemClock);
  const jobs = createPgBossJobs({ pool: db.pool, connectionString: env.databaseUrl, schema, workers: false });
  await jobs.start();
  const web = { mode: "off", webRoot: DEFAULT_WEB_ROOT, host: env.host, hmrPort: false, cacheDir: path.join(storageDir, "vite") } as const;
  const app = await buildApp({ env, db, logger: false, web, ports: { auth, jobs, mailer, push } });
  await app.ready();
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error("test app is not listening on a TCP port");
  const origin = `http://127.0.0.1:${address.port}`;
  if (app.hasDecorator("tnAppOrigin")) app.tnAppOrigin = origin;

  async function person(name: string): Promise<Person> {
    const email = `${name}-${uniq()}@test.local`;
    const user = await seedUser(db, { email, name, emailVerified: true });
    const cookie = `dev-${uniq()}`;
    auth.addDevice(cookie, [user]);
    return { id: user.id, user, email, cookie, headers: { cookie: `tn-fake=${cookie}`, "x-tn-account": "0", "x-tn-user": user.id, origin } };
  }

  const m8: CommentsApp = {
    app,
    db,
    jobs,
    mailer,
    push,
    origin,
    async seedWorld() {
      const owner = await person("Alice");
      const member = await person("Bob");
      const ws = await seedWorkspace(db, { owner: owner.user });
      await seedMember(db, { workspaceId: ws.workspaceId, userId: member.id });
      const privateTeamId = await seedTeam(db, { workspaceId: ws.workspaceId, name: `Secret-${uniq()}`, visibility: "private" });
      await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privateTeamId, userId: owner.id, role: "owner" });
      return { workspaceId: ws.workspaceId, openTeamId: ws.teamId, privateTeamId, owner, member };
    },
    async createPage(who, w, teamId) {
      const res = await m8.as(who).post(`/api/v1/workspaces/${w.workspaceId}/pages`, {
        teamId,
        parentPageId: null,
        afterId: null,
        title: `Page ${uniq()}`,
      });
      if (res.status !== 201) throw new Error(`createPage failed (${res.status})`);
      return (res.data as { page: { id: PageId } }).page.id;
    },
    as(who) {
      const send = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, init: { body?: unknown; headers?: Record<string, string> }): Promise<Reply> => {
        const res = await app.inject({
          method,
          url,
          headers: { ...who.headers, ...init.headers, ...(method === "GET" ? {} : { "content-type": "application/json" }) },
          ...(init.body === undefined ? {} : { payload: JSON.stringify(init.body) }),
        });
        return { status: res.statusCode, data: res.body === "" ? undefined : res.json() };
      };
      return {
        get: (url) => send("GET", url, {}),
        post: (url, body) => send("POST", url, { body }),
        put: (url, body, headers) => send("PUT", url, { body, ...(headers === undefined ? {} : { headers }) }),
        patch: (url, body) => send("PATCH", url, { body }),
        del: (url, body = {}) => send("DELETE", url, { body }),
      };
    },
    runNotifyJobs: () => runQueuedJobs(jobs, NOTIFY_JOBS),
    openSocket(who, workspaceId) {
      const qs = new URLSearchParams({ account: "0", user: who.id });
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws?${qs.toString()}`, { headers: { cookie: who.headers["cookie"] ?? "", origin } });
      const messages: Record<string, unknown>[] = [];
      const waiters: Array<{ accept: (msg: Record<string, unknown>) => boolean; resolve: (msg: Record<string, unknown>) => void }> = [];
      const socketApi: TestSocket = {
        messages,
        close: () => socket.close(),
        waitFor: (accept) => {
          const seen = messages.find(accept);
          if (seen !== undefined) return Promise.resolve(seen);
          return new Promise((resolve) => waiters.push({ accept, resolve }));
        },
      };
      return new Promise((resolve, reject) => {
        socket.on("message", (data) => {
          const msg = JSON.parse(data.toString()) as Record<string, unknown>;
          if (msg["type"] === "caught_up") return resolve(socketApi);
          messages.push(msg);
          for (const waiter of waiters.filter((x) => x.accept(msg))) {
            waiters.splice(waiters.indexOf(waiter), 1);
            waiter.resolve(msg);
          }
        });
        socket.once("error", reject);
        socket.once("open", () => socket.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId, since: null, epoch: null })));
      });
    },
    async close() {
      await app.close();
      await jobs.stop();
      await db.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.close();
      fs.rmSync(storageDir, { recursive: true, force: true });
    },
  };
  return m8;
}
