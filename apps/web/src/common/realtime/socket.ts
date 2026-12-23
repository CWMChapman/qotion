// The only /ws owner on the web side (SKILL §9). Wire shapes: contracts/events/v1.ts.
import {
  PROTOCOL,
  parseServerMessage,
  type WorkspaceId,
  type WsClientMessage,
} from "@tn/core/contracts";

import {
  DEAD_CLOSE_CODE,
  NORMAL_CLOSE_CODE,
  PING_MS,
  REHELLO_MS,
  TERMINAL_CLOSE_CODES,
  addListener,
  assertNever,
  backoffDelay,
  connectUrl,
  parseFrame,
  unknownTypeOf,
} from "./socketWire.ts";
import { createLiveness, listenForWake, type Liveness } from "./socketLiveness.ts";

import type {
  Socket,
  SocketCaughtUpHandler,
  SocketEvent,
  SocketEventHandler,
  SocketNoticeHandler,
  SocketOptions,
  SocketResetHandler,
  SocketStatus,
  SocketStatusHandler,
  SocketTimer,
  SocketWebSocketFactory,
} from "./socketTypes.ts";

export type * from "./socketTypes.ts";

class SocketConnection implements Socket {
  private readonly url: string;
  private readonly workspaceId: WorkspaceId;
  private readonly impl: SocketWebSocketFactory;
  private readonly random: () => number;
  private readonly timer: SocketTimer;
  private readonly events = new Set<SocketEventHandler>();
  private readonly notices = new Set<SocketNoticeHandler>();
  private readonly caughtUps = new Set<SocketCaughtUpHandler>();
  private readonly resets = new Set<SocketResetHandler>();
  private readonly statuses = new Set<SocketStatusHandler>();
  private readonly loggedUnknown = new Set<string>();
  private socket: WebSocket | null = null;
  private status: SocketStatus = "connecting";
  private lastSeq: number | null = null;
  private epoch: string | null = null;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setTimeout> | null = null;
  private rehelloCooldown: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private readonly liveness: Liveness;
  private readonly unlisten: () => void;

  constructor(options: SocketOptions) {
    this.url = connectUrl(options.url, options.accountIndex, options.userId);
    this.workspaceId = options.workspaceId;
    this.impl = options.WebSocketImpl ?? WebSocket;
    this.random = options.random ?? Math.random;
    this.timer = options.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.liveness = createLiveness({ timer: this.timer, now: () => Date.now(), onDead: () => this.handleDead() });
    this.unlisten = listenForWake(
      () => this.handleOnline(),
      () => this.probe(),
    );
    this.connect();
  }

  subscribe(fn: SocketEventHandler): () => void {
    return addListener(this.events, fn);
  }

  onNotice(fn: SocketNoticeHandler): () => void {
    return addListener(this.notices, fn);
  }

  onCaughtUp(fn: SocketCaughtUpHandler): () => void {
    return addListener(this.caughtUps, fn);
  }

  onReset(fn: SocketResetHandler): () => void {
    return addListener(this.resets, fn);
  }

  onStatus(fn: SocketStatusHandler): () => void {
    const remove = addListener(this.statuses, fn);
    fn(this.status);
    return remove;
  }

  close(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.clearTimers();
    this.setStatus("closed");
    const socket = this.socket;
    this.socket = null;
    socket?.close(NORMAL_CLOSE_CODE, "client closed");
  }

  private connect(): void {
    if (this.stopped) return;
    this.setStatus("connecting");
    const socket = new this.impl(this.url);
    this.socket = socket;
    // An abandoned socket can still fire much later; only the current one is listened to.
    socket.onopen = () => {
      if (this.socket === socket) this.handleOpen();
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) this.handleFrame(event.data);
    };
    socket.onclose = (event) => {
      if (this.socket === socket) this.handleClose(event.code);
    };
  }

  // Drop the current socket without waiting for its close: over a dead path it may never arrive.
  private abandon(reason: string): void {
    const socket = this.socket;
    this.socket = null;
    this.clearPing();
    socket?.close(DEAD_CLOSE_CODE, reason);
  }

  private handleDead(): void {
    if (this.stopped || this.socket === null) return;
    this.abandon("liveness timeout");
    this.attempt = 0;
    this.scheduleReconnect();
  }

  private handleOnline(): void {
    if (this.status !== "connecting") {
      this.probe();
      return;
    }
    this.clearReconnect();
    this.abandon("network back");
    this.attempt = 0;
    this.connect();
  }

  private probe(): void {
    if (this.status === "open" && this.liveness.silentFor() >= PING_MS) this.sendPing();
  }

  private handleOpen(): void {
    this.attempt = 0;
    this.setStatus("open");
    this.sendHello();
    this.schedulePing();
  }

  private handleFrame(data: unknown): void {
    this.liveness.frameSeen();
    const raw = parseFrame(data);
    const message = parseServerMessage(raw);
    switch (message.type) {
      case "event":
        this.handleEvent(message);
        break;
      case "caught_up":
        this.lastSeq = message.seq;
        this.epoch = message.epoch;
        for (const listener of this.caughtUps) listener();
        break;
      case "reset":
        this.handleReset();
        break;
      case "upgrade_required":
        this.stop("upgrade-required");
        break;
      case "pong":
      case "error":
        break;
      case "notice":
        // Notices are per-user and carry no seq; deliver without touching seq tracking.
        for (const listener of this.notices) listener(message);
        break;
      case "unknown_event":
        // A newer server's event: nothing to dispatch, but the seq chain must move past it.
        this.advance(message);
        this.logUnknown(raw);
        break;
      case "unknown":
        this.logUnknown(raw);
        break;
      default:
        assertNever(message);
    }
  }

  private handleEvent(event: SocketEvent): void {
    if (!this.advance(event)) return;
    for (const listener of this.events) listener(event);
  }

  private advance({ seq, prev }: { seq: number; prev: number }): boolean {
    // A gap is normal (filtered rows), but the stream itself must stay chained: re-hello from our cursor.
    if (this.lastSeq !== null && prev !== this.lastSeq) {
      this.requestHello();
      return false;
    }
    this.lastSeq = seq;
    return true;
  }

  private handleReset(): void {
    // Drop the cursor and let subscribers refetch; the server replays from the start on this connection.
    this.lastSeq = null;
    this.epoch = null;
    for (const listener of this.resets) listener();
  }

  private requestHello(): void {
    if (this.rehelloCooldown !== null) return;
    this.rehelloCooldown = this.timer(() => {
      this.rehelloCooldown = null;
    }, REHELLO_MS);
    this.sendHello();
  }

  private sendHello(): void {
    if (this.socket === null) return;
    const hello = {
      type: "hello",
      protocol: PROTOCOL,
      workspaceId: this.workspaceId,
      since: this.lastSeq,
      epoch: this.epoch,
    } satisfies WsClientMessage;
    this.socket.send(JSON.stringify(hello));
  }

  private schedulePing(): void {
    this.clearPingTimer();
    this.pingTimer = this.timer(() => {
      this.pingTimer = null;
      if (this.socket === null) return;
      this.sendPing();
      this.schedulePing();
    }, PING_MS);
  }

  private sendPing(): void {
    if (this.socket === null) return;
    const ping = { type: "ping" } satisfies WsClientMessage;
    this.socket.send(JSON.stringify(ping));
    this.liveness.pingSent();
  }

  private handleClose(code: number): void {
    this.socket = null;
    this.clearPing();
    if (this.stopped) return;
    if (TERMINAL_CLOSE_CODES.includes(code)) {
      this.stopped = true;
      this.clearTimers();
      this.setStatus("closed");
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    this.setStatus("connecting");
    const delay = backoffDelay(this.attempt, this.random);
    this.attempt += 1;
    this.reconnectTimer = this.timer(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private stop(status: SocketStatus): void {
    this.stopped = true;
    this.clearTimers();
    this.setStatus(status);
    const socket = this.socket;
    this.socket = null;
    socket?.close(NORMAL_CLOSE_CODE, "client stopped");
  }

  private clearPing(): void {
    this.liveness.stop();
    this.clearPingTimer();
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      globalThis.clearTimeout(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearTimers(): void {
    this.unlisten();
    this.clearPing();
    this.clearReconnect();
    if (this.rehelloCooldown !== null) {
      globalThis.clearTimeout(this.rehelloCooldown);
      this.rehelloCooldown = null;
    }
  }

  private setStatus(status: SocketStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statuses) listener(status);
  }

  private logUnknown(raw: unknown): void {
    const key = unknownTypeOf(raw);
    if (this.loggedUnknown.has(key)) return;
    this.loggedUnknown.add(key);
    console.warn(`[tn:realtime] ignoring unsupported message type "${key}"`);
  }
}

export function createSocket(options: SocketOptions): Socket {
  return new SocketConnection(options);
}
