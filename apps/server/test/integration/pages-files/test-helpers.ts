import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  CreateFileResponse,
  PageResponse,
  type FileId,
  type PageId,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { buildApp } from "../../../src/app.ts";
import { createDb, type Db } from "../../../src/db/client.ts";
import { loadEnv } from "../../../src/env.ts";
import type { AuthUser } from "../../../src/infra/auth/port.ts";
import { createPgBossJobs } from "../../../src/infra/jobs/pgboss.ts";
import type { Jobs } from "../../../src/infra/jobs/port.ts";
import { DEFAULT_WEB_ROOT } from "../../../src/http/web.ts";
import { seedUser } from "../../../src/modules/identity/test-helpers.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../../src/modules/workspaces/test-helpers.ts";
import { createFakeAuth, type FakeAuth } from "../../harness/fake-auth.ts";
import { runQueuedJobs } from "../../harness/jobs.ts";
import { startTestServer, type TestServer } from "../../harness/server.ts";

export const uniq = (): string => randomUUID().replaceAll("-", "").slice(-10);

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

export type Person = {
  user: AuthUser;
  id: UserId;
  cookie: string;
  headers: Record<string, string>;
  deviceHeaders: Record<string, string>;
};

export type PagesHarness = {
  db: Db;
  auth: FakeAuth;
  jobs: Jobs;
  server: TestServer;
  appUrl: string;
  wsUrl: string;
  origin: string;
  signIn(user: AuthUser, accountIndex?: number): Person;
  signInDevice(users: AuthUser[]): { cookie: string; deviceHeaders: Record<string, string> };
  sessionIdOf(cookie: string, accountIndex?: number): Promise<string>;
  runJobs(names: readonly string[]): Promise<number>;
  close(): Promise<void>;
};

/** Full `buildApp` + `startTestServer` over real Postgres, local blob storage, `FakeAuth`, and isolated pg-boss. */
export async function startPagesHarness(): Promise<PagesHarness> {
  const schema = `m3_int_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-m3-files-"));
  const baseEnv = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: loadEnv().databaseUrl,
    LOG_LEVEL: "warn",
    WEB_MODE: "off",
    API_DOCS: "off",
    STORAGE: `local:${storageDir}`,
  });
  const db = createDb({ databaseUrl: baseEnv.databaseUrl, dbPoolSize: 5 });
  const auth = createFakeAuth();
  const jobs = createPgBossJobs({ pool: db.pool, connectionString: baseEnv.databaseUrl, schema, workers: false });
  await jobs.start();

  const app = await buildApp({
    env: baseEnv,
    db,
    logger: false,
    web: {
      mode: "off",
      webRoot: DEFAULT_WEB_ROOT,
      host: baseEnv.host,
      hmrPort: false,
      cacheDir: path.join(storageDir, "vite-cache"),
    },
    ports: { auth, jobs },
  });
  await app.ready();
  const server = await startTestServer(app);

  return {
    db,
    auth,
    jobs,
    server,
    appUrl: server.url,
    wsUrl: server.wsUrl,
    origin: server.origin,
    signIn(user, accountIndex = 0) {
      const cookie = `dev-${uniq()}`;
      auth.addDevice(cookie, [user]);
      return {
        user,
        id: user.id,
        cookie,
        headers: {
          cookie: `tn-fake=${cookie}`,
          "x-tn-account": String(accountIndex),
          "x-tn-user": user.id,
          origin: server.origin,
        },
        deviceHeaders: { cookie: `tn-fake=${cookie}`, origin: server.origin },
      };
    },
    signInDevice(users) {
      const cookie = `dev-${uniq()}`;
      auth.addDevice(cookie, users);
      return { cookie, deviceHeaders: { cookie: `tn-fake=${cookie}`, origin: server.origin } };
    },
    async sessionIdOf(cookie, accountIndex = 0) {
      const accounts = await auth.listAccounts(new Headers({ cookie: `tn-fake=${cookie}` }));
      const found = accounts[accountIndex];
      if (found === undefined) throw new Error(`no session at index ${accountIndex}`);
      return found.sessionId;
    },
    runJobs: (names) => runQueuedJobs(jobs, names),
    async close() {
      await server.close();
      await jobs.stop();
      await db.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.close();
      fs.rmSync(storageDir, { recursive: true, force: true });
    },
  };
}

export type PagesWorld = {
  workspaceId: WorkspaceId;
  openTeamId: TeamId;
  privateTeamId: TeamId;
  owner: Person;
  member: Person;
  outsider: Person;
};

/** Seeds workspace W with owner A (in open + private teams), member B (in open team only), and outsider C. */
export async function seedPagesWorld(h: PagesHarness): Promise<PagesWorld> {
  const ownerUser = await seedUser(h.db, { email: `owner-${uniq()}@test.local`, name: "Alice" });
  const ws = await seedWorkspace(h.db, { owner: ownerUser });
  const memberUser = await seedUser(h.db, { email: `member-${uniq()}@test.local`, name: "Bob" });
  await seedMember(h.db, { workspaceId: ws.workspaceId, userId: memberUser.id });
  const outsiderUser = await seedUser(h.db, { email: `outsider-${uniq()}@test.local`, name: "Eve" });

  const privateTeamId = await seedTeam(h.db, {
    workspaceId: ws.workspaceId,
    name: `Secret-${uniq()}`,
    visibility: "private",
  });
  await seedTeamMember(h.db, { workspaceId: ws.workspaceId, teamId: privateTeamId, userId: ownerUser.id, role: "owner" });

  return {
    workspaceId: ws.workspaceId,
    openTeamId: ws.teamId,
    privateTeamId,
    owner: h.signIn(ownerUser),
    member: h.signIn(memberUser),
    outsider: h.signIn(outsiderUser),
  };
}

export async function makePngBytes(): Promise<Buffer> {
  return sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 20, g: 40, b: 80, alpha: 1 } } })
    .png()
    .toBuffer();
}

export async function apiJson<T>(
  h: PagesHarness,
  who: Person,
  init: { method: string; path: string; body?: unknown },
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${h.appUrl}${init.path}`, {
    method: init.method,
    headers: {
      ...who.headers,
      ...(init.body !== undefined || init.method === "DELETE" ? { "content-type": "application/json" } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await res.text();
  const data = (text.length === 0 ? undefined : JSON.parse(text)) as T;
  return { status: res.status, data };
}

export async function createPage(
  h: PagesHarness,
  who: Person,
  opts: { workspaceId: WorkspaceId; teamId: TeamId; parentPageId?: PageId; title: string },
): Promise<PageId> {
  const res = await apiJson<unknown>(h, who, {
    method: "POST",
    path: `/api/v1/workspaces/${opts.workspaceId}/pages`,
    body: {
      teamId: opts.teamId,
      parentPageId: opts.parentPageId ?? null,
      afterId: null,
      title: opts.title,
    },
  });
  if (res.status !== 201) throw new Error(`createPage failed (${res.status}): ${JSON.stringify(res.data)}`);
  return PageResponse.parse(res.data).page.id;
}

export async function uploadPngForPage(
  h: PagesHarness,
  who: Person,
  opts: { workspaceId: WorkspaceId; pageId: PageId; name?: string },
): Promise<FileId> {
  const bytes = await makePngBytes();
  const created = await apiJson<unknown>(h, who, {
    method: "POST",
    path: `/api/v1/workspaces/${opts.workspaceId}/files`,
    body: { pageId: opts.pageId, name: opts.name ?? "secret.png", mime: "image/png", size: bytes.length },
  });
  if (created.status !== 201) throw new Error(`createFile failed: ${created.status}`);
  const parsed = CreateFileResponse.parse(created.data);
  const putRes = await fetch(`${h.appUrl}${parsed.upload.url}`, {
    method: "PUT",
    headers: { ...who.deviceHeaders, "content-type": "application/octet-stream" },
    body: new Uint8Array(bytes),
  });
  if (putRes.status !== 204) throw new Error(`PUT file failed: ${putRes.status}`);
  const done = await apiJson<unknown>(h, who, {
    method: "POST",
    path: `/api/v1/workspaces/${opts.workspaceId}/files/${parsed.file.id}/complete`,
    body: {},
  });
  if (done.status !== 200) throw new Error(`complete file failed: ${done.status}`);
  await h.runJobs(["file-thumbnail"]);
  return parsed.file.id;
}
