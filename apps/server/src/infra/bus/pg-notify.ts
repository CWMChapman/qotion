import { z } from "zod";
import type pg from "pg";
import {
  NOTICE_READ_IDS_MAX,
  NotificationId,
  TeamId,
  UserId,
  WorkspaceId,
  CollectionId,
  PageId,
} from "@tn/core/contracts";
import type { Bus, BusMessage } from "./port.ts";
import {
  addBusSubscriber,
  dispatchBusSubscribers,
  encodeBusMessage,
  type BusLogger,
} from "./inprocess.ts";

const CHANNEL_IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

const ActivityBusMessageSchema = z.object({
  kind: z.literal("activity").optional(),
  workspaceId: WorkspaceId,
  teamId: TeamId.nullable(),
  seq: z.number(),
  activityId: z.string(),
  verb: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  actorId: z.string(),
  actorKind: z.enum(["user", "agent", "system"]),
  clientMutationId: z.string(),
  at: z.string(),
  event: z.record(z.string(), z.unknown()).nullable(),
});

const NoticeCreatedBusSchema = z.object({
  kind: z.literal("notice"),
  workspaceId: WorkspaceId,
  recipientUserId: UserId,
  notice: z.literal("notification.created"),
  notificationId: NotificationId,
});

const NoticeReadBusSchema = z.object({
  kind: z.literal("notice"),
  workspaceId: WorkspaceId,
  recipientUserId: UserId,
  notice: z.literal("notification.read"),
  ids: z.union([z.array(NotificationId).max(NOTICE_READ_IDS_MAX), z.literal("all")]),
  unreadCount: z.number().int().min(0),
});

const FavoritesChangedBusSchema = z.object({
  kind: z.literal("notice"),
  workspaceId: WorkspaceId,
  recipientUserId: UserId,
  notice: z.literal("favorites.changed"),
});

const WorkspaceUpdatedBusSchema = z.object({
  kind: z.literal("notice"),
  workspaceId: WorkspaceId,
  notice: z.literal("workspace.updated"),
});

const NoticeRemovedBusSchema = z.object({
  kind: z.literal("notice"),
  workspaceId: WorkspaceId,
  recipientUserId: UserId,
  notice: z.literal("notification.removed"),
  ids: z.array(NotificationId).max(NOTICE_READ_IDS_MAX),
  unreadCount: z.number().int().min(0),
});

const RowDerivedBusSchema = z.object({
  kind: z.literal("notice"),
  workspaceId: WorkspaceId,
  teamId: TeamId,
  notice: z.literal("row.derived"),
  collectionId: CollectionId,
  rowId: PageId,
});

const BusMessageSchema = z.union([
  ActivityBusMessageSchema,
  NoticeCreatedBusSchema,
  NoticeReadBusSchema,
  FavoritesChangedBusSchema,
  NoticeRemovedBusSchema,
  RowDerivedBusSchema,
  WorkspaceUpdatedBusSchema,
]);

const defaultLogger: BusLogger = {
  error: (obj, msg) => console.error(msg, obj),
};

export type PgNotifyBusOptions = {
  pool: pg.Pool;
  channel?: string;
  logger?: BusLogger;
  /**
   * Called each time the LISTEN connection is re-established after a loss. Messages published while it
   * was down are gone (the bus is lossy), so a consumer such as `/ws` should re-sync its clients here.
   */
  onReconnected?: () => void;
  /** Reconnect backoff bounds in ms; defaults 200 / 5000. */
  reconnectDelayMs?: { min: number; max: number };
};

type ListenerState = {
  pool: pg.Pool;
  channel: string;
  logger: BusLogger;
  subscribers: Map<WorkspaceId, Set<(msg: BusMessage) => void>>;
  isClosed: () => boolean;
  /** The connection died (error or end). Called at most once per connection. */
  onLost: (conn: pg.PoolClient, err: Error) => void;
};

async function connectListener(state: ListenerState): Promise<pg.PoolClient | undefined> {
  const conn = await state.pool.connect();
  if (state.isClosed()) {
    conn.release();
    return undefined;
  }
  let lost = false;
  const lose = (err: Error): void => {
    if (lost) return;
    lost = true;
    state.onLost(conn, err);
  };
  conn.on("error", (err) => {
    state.logger.error({ err, channel: state.channel }, "pg-notify listener client error");
    lose(err);
  });
  conn.on("end", () => lose(new Error("pg-notify listener connection ended")));
  conn.on("notification", (note) => {
    if (note.channel !== state.channel || !note.payload) return;
    try {
      const parsed = BusMessageSchema.parse(JSON.parse(note.payload));
      dispatchBusSubscribers(state.subscribers, parsed, state.logger);
    } catch (err) {
      state.logger.error({ err, channel: state.channel }, "pg-notify payload parse error");
    }
  });
  try {
    await conn.query(`LISTEN "${state.channel}"`);
  } catch (err) {
    lost = true;
    conn.release(err instanceof Error ? err : new Error(String(err)));
    throw err;
  }
  return conn;
}

type SupervisorOptions = {
  pool: pg.Pool;
  channel: string;
  logger: BusLogger;
  subscribers: Map<WorkspaceId, Set<(msg: BusMessage) => void>>;
  onReconnected: (() => void) | undefined;
  delays: { min: number; max: number };
};

/** Keeps one LISTEN connection alive: on loss it destroys the client and reconnects with backoff. */
class ListenerSupervisor {
  readonly ready: Promise<void>;
  private closed = false;
  private client: pg.PoolClient | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private failures = 0;
  private readonly state: ListenerState;
  private readonly opts: SupervisorOptions;

  constructor(opts: SupervisorOptions) {
    this.opts = opts;
    this.state = {
      pool: opts.pool,
      channel: opts.channel,
      logger: opts.logger,
      subscribers: opts.subscribers,
      isClosed: () => this.closed,
      onLost: (conn, err) => this.lost(conn, err),
    };
    this.ready = this.connect(false);
  }

  private lost(conn: pg.PoolClient, err: Error): void {
    // After stop() the connection is released there (or already was); never release it twice.
    if (this.closed) return;
    if (this.client === conn) this.client = undefined;
    // A truthy argument makes the pool destroy the connection instead of reusing it.
    conn.release(err);
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.retryTimer !== undefined) return;
    const { min, max } = this.opts.delays;
    const delay = Math.min(max, min * 2 ** this.failures);
    this.failures += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect(true);
    }, delay);
    this.retryTimer.unref();
  }

  private async connect(isReconnect: boolean): Promise<void> {
    const { logger, channel } = this.opts;
    try {
      const conn = await connectListener(this.state);
      if (conn === undefined) return;
      if (this.closed) {
        conn.release();
        return;
      }
      this.client = conn;
      this.failures = 0;
      if (isReconnect) this.announceReconnected();
    } catch (err) {
      if (this.closed) return;
      logger.error({ err, channel }, isReconnect ? "pg-notify reconnect error" : "pg-notify startup error");
      this.scheduleReconnect();
    }
  }

  private announceReconnected(): void {
    const { logger, channel } = this.opts;
    logger.error({ channel }, "pg-notify listener reconnected; messages in the gap were lost");
    try {
      this.opts.onReconnected?.();
    } catch (err) {
      logger.error({ err, channel }, "pg-notify onReconnected handler error");
    }
  }

  async stop(): Promise<void> {
    this.closed = true;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    await this.ready;
    const conn = this.client;
    this.client = undefined;
    if (!conn) return;
    try {
      await conn.query(`UNLISTEN "${this.opts.channel}"`);
      conn.release();
    } catch (err) {
      conn.release(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

/**
 * Postgres LISTEN/NOTIFY Bus: one dedicated pool.connect() client listening on `channel`,
 * dispatching parsed messages by `workspaceId`. If that connection errors or ends (DB restart, idle
 * kill) it is destroyed and re-established with backoff, then `onReconnected` fires.
 */
export function createPgNotifyBus({
  pool,
  channel = "tn_bus",
  logger = defaultLogger,
  onReconnected,
  reconnectDelayMs = { min: 200, max: 5_000 },
}: PgNotifyBusOptions): Bus {
  if (!CHANNEL_IDENT.test(channel)) {
    throw new Error(`Invalid Postgres LISTEN channel "${channel}"`);
  }

  const subscribers = new Map<WorkspaceId, Set<(msg: BusMessage) => void>>();
  const listener = new ListenerSupervisor({ pool, channel, logger, subscribers, onReconnected, delays: reconnectDelayMs });
  let closed = false;
  let closing: Promise<void> | undefined;

  return {
    publish(msg) {
      const json = encodeBusMessage(msg);
      if (closed) return;
      void listener.ready
        .then(() => (closed ? undefined : pool.query("SELECT pg_notify($1, $2)", [channel, json])))
        .catch((err) => {
          logger.error({ err, channel, workspaceId: msg.workspaceId }, "pg-notify publish error");
        });
    },
    subscribe(workspaceId, fn) {
      return addBusSubscriber(subscribers, workspaceId, fn);
    },
    close() {
      return (closing ??= (async () => {
        closed = true;
        subscribers.clear();
        await listener.stop();
      })());
    },
  };
}
