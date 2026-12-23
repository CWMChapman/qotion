import { randomUUID } from "node:crypto";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";
import { DOC_SCHEMA_VERSION, DeriveBlocksPayload, parseCollabStateless, type CollabStatelessRead, type PageId } from "@tn/core/contracts";
import { buildTestApp } from "../../../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { seedPage } from "../../../../../test/harness/content.ts";
import { getTestDb } from "../../../../../test/harness/db.ts";
import { createFakeAuth, type FakeAuth } from "../../../../../test/harness/fake-auth.ts";
import { startTestServer, type TestServer } from "../../../../../test/harness/server.ts";
import { loadEnv } from "../../../../env.ts";
import { securityPlugin } from "../../../../http/security.ts";
import type { AuthUser } from "../../../../infra/auth/port.ts";
import { createPgBossJobs } from "../../../../infra/jobs/pgboss.ts";
import type { Jobs } from "../../../../infra/jobs/port.ts";
import { seedUser } from "../../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../../../workspaces/index.ts";
import { seedMember, seedWorkspace } from "../../../workspaces/test-helpers.ts";
import { createPagesPort } from "../../pages/access.ts";
import { createCollab, type Collab, type CollabOptions } from "./hocuspocus.ts";

const uniq = (): string => randomUUID().replaceAll("-", "").slice(-10);

/** Resolves once, whenever it is first called; later calls are ignored. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

export type World = {
  workspaceId: Awaited<ReturnType<typeof seedWorkspace>>["workspaceId"];
  teamId: Awaited<ReturnType<typeof seedWorkspace>>["teamId"];
  owner: AuthUser;
  member: AuthUser;
  pageId: PageId;
};

/** A workspace with an owner and a plain member (both in its open default team) and one page in that team. */
export async function seedWorld(): Promise<World> {
  const db = getTestDb();
  const owner = await seedUser(db, { email: `owner-${uniq()}@example.test`, name: "Ada Owner" });
  const base = await seedWorkspace(db, { owner });
  const member = await seedUser(db, { email: `member-${uniq()}@example.test`, name: "Bea Member" });
  await seedMember(db, { workspaceId: base.workspaceId, userId: member.id });
  const pageId = await seedPage(db.orm, { workspaceId: base.workspaceId, teamId: base.teamId, createdBy: owner.id });
  return { workspaceId: base.workspaceId, teamId: base.teamId, owner, member, pageId };
}

export type Harness = {
  auth: FakeAuth;
  jobs: Jobs;
  collab: Collab;
  server: TestServer;
  /** Signs `user` in on a fresh device and returns its cookie value. */
  signIn(user: AuthUser): string;
  sessionIdOf(cookie: string): Promise<string>;
  /** Resolves with the name of the next document the server saved. */
  nextStore(): Promise<string>;
  /** Resolves once the server has handled everything `client` sent before this call (stateless echo). */
  barrier(client: Client): Promise<void>;
  clients: Client[];
  close(): Promise<void>;
};

export type HarnessOptions = CollabOptions & { maxSocketsPerUser?: number };

async function startJobs(): Promise<Jobs> {
  const db = getTestDb();
  const jobs = createPgBossJobs({ pool: db.pool, connectionString: loadEnv().databaseUrl, schema: "pgboss", workers: false });
  await jobs.register({ name: "derive-blocks", schema: DeriveBlocksPayload, handler: async () => undefined });
  await jobs.start();
  return jobs;
}

/** Hooks the tests wait on instead of sleeping: a document was saved, a stateless echo reached the server. */
function installProbes(collab: Collab) {
  const stores: Array<(name: string) => void> = [];
  const barriers = new Map<string, () => void>();
  collab.hocuspocus.configuration.extensions.push({
    afterStoreDocument: async ({ documentName }) => {
      for (const resolve of stores.splice(0)) resolve(documentName);
    },
    onStateless: async ({ payload }) => {
      barriers.get(payload)?.();
    },
  });
  return {
    nextStore(): Promise<string> {
      const d = deferred<string>();
      stores.push(d.resolve);
      return d.promise;
    },
    async barrier(client: Client): Promise<void> {
      const token = `barrier-${uniq()}`;
      const d = deferred<void>();
      barriers.set(token, () => d.resolve());
      client.provider.sendStateless(token);
      await d.promise;
      barriers.delete(token);
    },
  };
}

async function startServer(collab: Collab): Promise<TestServer> {
  const app = await buildTestApp({
    plugins: [
      {
        plugin: securityPlugin,
        opts: { appOrigin: "http://127.0.0.1:0", webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null },
      },
      { plugin: collab.collabPlugin },
    ],
  });
  return startTestServer(app);
}

export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const db = getTestDb();
  const auth = createFakeAuth();
  const jobs = await startJobs();
  const { maxSocketsPerUser, ...collabOptions } = options;
  const collab = createCollab(
    {
      db,
      auth,
      access: createWorkspaceAccess({ orm: db.orm }),
      pagesPort: createPagesPort(db),
      jobs,
      env: { realtimeMaxSocketsPerUser: maxSocketsPerUser ?? 20 },
      now: () => FIXED_NOW,
    },
    collabOptions,
  );
  const probes = installProbes(collab);
  const server = await startServer(collab);
  const clients: Client[] = [];
  return {
    auth,
    jobs,
    collab,
    server,
    clients,
    ...probes,
    signIn(user) {
      const cookie = `ck-${uniq()}`;
      auth.addDevice(cookie, [user]);
      return cookie;
    },
    async sessionIdOf(cookie) {
      const [account] = await auth.listAccounts(new Headers({ cookie: `tn-fake=${cookie}` }));
      if (account === undefined) throw new Error("no session for cookie");
      return account.sessionId;
    },
    async close() {
      for (const client of clients) client.destroy();
      await server.close();
      await jobs.stop();
    },
  };
}

export type Client = {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  socket: HocuspocusProviderWebsocket;
  /** Resolves when the first sync with the server completed. */
  synced: Promise<void>;
  /** Resolves with the reason when the server refuses this document. */
  authFailed: Promise<string>;
  /** Resolves with the code when the WebSocket itself closed. */
  socketClosed: Promise<number>;
  /** Resolves when the provider saw any close (document-level or socket-level). */
  closed: Promise<void>;
  /** The next stateless message from the server, in arrival order. */
  nextStateless(): Promise<CollabStatelessRead>;
  destroy(): void;
};

export type ClientOptions = {
  cookie: string;
  user: AuthUser;
  pageId: PageId;
  editorSchemaVersion?: number;
  origin?: string;
  /** Extra query parameters the client invents (they must grant nothing). */
  extraQuery?: Record<string, string>;
  token?: string;
  awareness?: boolean;
  /** Attach to this socket instead of opening one. */
  shareSocket?: Client["socket"];
};

export function collabUrl(
  h: Harness,
  user: AuthUser,
  o: { extra?: Record<string, string>; version?: number } = {},
): string {
  const query = new URLSearchParams({
    account: "0",
    user: user.id,
    editorSchemaVersion: String(o.version ?? DOC_SCHEMA_VERSION),
    ...o.extra,
  });
  return `${h.server.wsUrl}/collab?${query.toString()}`;
}

export function connectClient(h: Harness, o: ClientOptions): Client {
  const rawClosed = deferred<number>();
  const headers = { cookie: `tn-fake=${o.cookie}`, origin: o.origin ?? h.server.origin };
  class AuthedWebSocket extends WebSocket {
    constructor(address: string | URL) {
      super(address, { headers });
      this.on("close", (code) => rawClosed.resolve(code));
    }
  }
  const url = collabUrl(h, o.user, {
    ...(o.extraQuery === undefined ? {} : { extra: o.extraQuery }),
    ...(o.editorSchemaVersion === undefined ? {} : { version: o.editorSchemaVersion }),
  });
  const socket =
    o.shareSocket ?? new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: AuthedWebSocket, maxAttempts: 1 });
  const doc = new Y.Doc();
  const synced = deferred<void>();
  const authFailed = deferred<string>();
  const closed = deferred<void>();
  const stateless: CollabStatelessRead[] = [];
  const waiting: Array<(m: CollabStatelessRead) => void> = [];
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: o.pageId,
    document: doc,
    token: o.token ?? "none",
    ...(o.awareness === true ? {} : { awareness: null }),
    onSynced: () => synced.resolve(),
    onAuthenticationFailed: ({ reason }) => authFailed.resolve(reason),
    onClose: () => closed.resolve(),
    onStateless: ({ payload }) => {
      const message = parseCollabStateless(payload);
      const next = waiting.shift();
      if (next === undefined) stateless.push(message);
      else next(message);
    },
  });
  provider.attach();
  const client: Client = {
    doc,
    provider,
    socket,
    synced: synced.promise,
    authFailed: authFailed.promise,
    socketClosed: rawClosed.promise,
    closed: closed.promise,
    nextStateless() {
      const queued = stateless.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve) => waiting.push(resolve));
    },
    destroy() {
      provider.destroy();
      if (o.shareSocket === undefined) socket.destroy();
    },
  };
  h.clients.push(client);
  return client;
}
