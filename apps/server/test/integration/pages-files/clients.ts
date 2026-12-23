import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";
import { DOC_SCHEMA_VERSION,
  parseCollabStateless,
  PROTOCOL,
  type CollabStatelessRead,
  type PageId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { deferred, type PagesHarness, type Person } from "./test-helpers.ts";

export type WsClient = {
  socket: WebSocket;
  next(): Promise<Record<string, unknown>>;
  closed: Promise<{ code: number; reason: string }>;
  close(): void;
};

export async function openWs(
  h: PagesHarness,
  who: Person,
  opts: { workspaceId: WorkspaceId; since?: number | null; epoch?: string | null },
): Promise<{ client: WsClient; caughtUp: Record<string, unknown> }> {
  const qs = new URLSearchParams({ account: "0", user: who.id });
  const socket = new WebSocket(`${h.wsUrl}/ws?${qs.toString()}`, {
    headers: { cookie: `tn-fake=${who.cookie}`, origin: h.origin },
  });
  const queue: Array<Record<string, unknown>> = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  const closed = deferred<{ code: number; reason: string }>();

  socket.on("message", (data) => {
    const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
    const waiter = waiters.shift();
    if (waiter !== undefined) waiter(parsed);
    else queue.push(parsed);
  });
  socket.on("close", (code, reason) => {
    closed.resolve({ code, reason: reason.toString() });
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", (err) => reject(err));
  });

  socket.send(
    JSON.stringify({
      type: "hello",
      protocol: PROTOCOL,
      workspaceId: opts.workspaceId,
      since: opts.since ?? null,
      epoch: opts.epoch ?? null,
    }),
  );

  const client: WsClient = {
    socket,
    closed: closed.promise,
    close: () => socket.close(),
    next() {
      const queued = queue.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        waiters.push(resolve);
        socket.once("close", (code) => reject(new Error(`ws closed (${code}) before message`)));
      });
    },
  };

  let msg = await client.next();
  while (msg["type"] !== "caught_up") {
    msg = await client.next();
  }
  return { client, caughtUp: msg };
}

export async function collectUntilCaughtUp(
  h: PagesHarness,
  who: Person,
  opts: { workspaceId: WorkspaceId; since?: number | null; epoch?: string | null },
): Promise<{ events: Array<Record<string, unknown>>; caughtUp: Record<string, unknown>; close: () => void }> {
  const qs = new URLSearchParams({ account: "0", user: who.id });
  const socket = new WebSocket(`${h.wsUrl}/ws?${qs.toString()}`, {
    headers: { cookie: `tn-fake=${who.cookie}`, origin: h.origin },
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", (err) => reject(err));
  });
  const events: Array<Record<string, unknown>> = [];
  const caughtUp = await new Promise<Record<string, unknown>>((resolve, reject) => {
    socket.on("message", (data) => {
      const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
      if (parsed["type"] === "caught_up") resolve(parsed);
      else events.push(parsed);
    });
    socket.once("close", (code) => reject(new Error(`ws closed (${code}) before caught_up`)));
    socket.send(
      JSON.stringify({
        type: "hello",
        protocol: PROTOCOL,
        workspaceId: opts.workspaceId,
        since: opts.since ?? null,
        epoch: opts.epoch ?? null,
      }),
    );
  });
  return { events, caughtUp, close: () => socket.close() };
}

export type CollabClient = {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  synced: Promise<void>;
  authFailed: Promise<string>;
  socketClosed: Promise<number>;
  nextStateless(): Promise<CollabStatelessRead>;
  destroy(): void;
};

export function connectCollab(h: PagesHarness, who: Person, pageId: PageId): CollabClient {
  const rawClosed = deferred<number>();
  class AuthedWebSocket extends WebSocket {
    constructor(address: string | URL) {
      super(address, { headers: { cookie: `tn-fake=${who.cookie}`, origin: h.origin } });
      this.on("close", (code) => rawClosed.resolve(code));
    }
  }
  const query = new URLSearchParams({ account: "0", user: who.id, editorSchemaVersion: String(DOC_SCHEMA_VERSION) });
  const socket = new HocuspocusProviderWebsocket({
    url: `${h.wsUrl}/collab?${query.toString()}`,
    WebSocketPolyfill: AuthedWebSocket,
    maxAttempts: 1,
  });
  const doc = new Y.Doc();
  const synced = deferred<void>();
  const authFailed = deferred<string>();
  const stateless: CollabStatelessRead[] = [];
  const waiting: Array<(m: CollabStatelessRead) => void> = [];

  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: pageId,
    document: doc,
    token: "none",
    awareness: null,
    onSynced: () => synced.resolve(),
    onAuthenticationFailed: ({ reason }) => authFailed.resolve(reason),
    onStateless: ({ payload }) => {
      const msg = parseCollabStateless(payload);
      const next = waiting.shift();
      if (next === undefined) stateless.push(msg);
      else next(msg);
    },
  });
  provider.attach();

  return {
    doc,
    provider,
    synced: synced.promise,
    authFailed: authFailed.promise,
    socketClosed: rawClosed.promise,
    nextStateless() {
      const queued = stateless.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve) => waiting.push(resolve));
    },
    destroy() {
      provider.destroy();
      socket.destroy();
    },
  };
}
