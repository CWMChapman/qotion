import {
  NotificationId,
  PROTOCOL,
  UserId,
  WorkspaceId,
  WsClientMessage,
} from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSocket,
  type Socket,
  type SocketEvent,
  type SocketNotice,
  type SocketOptions,
  type SocketWebSocketFactory,
} from "./socket.ts";

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const WORKSPACE = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const TEAM = "01950000-0000-7000-8000-000000000020";
const PAGE = "01950000-0000-7000-8000-000000000030";
const AT = "2026-12-09T11:00:00.000Z";

type HelloFrame = { type: "hello"; protocol: number; workspaceId: string; since: number | null; epoch: string | null };

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    // The client closes deliberately; the fake does not echo an onclose for it.
  }

  open(): void {
    this.onopen?.();
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  closeWith(code: number): void {
    this.onclose?.({ code });
  }
}

const OPTIONS: SocketOptions = {
  url: "ws://test/ws",
  accountIndex: 0,
  userId: USER,
  workspaceId: WORKSPACE,
  WebSocketImpl: FakeWebSocket as unknown as SocketWebSocketFactory,
  random: () => 1,
};

function caughtUp(seq: number): unknown {
  return { type: "caught_up", seq, epoch: "e1" };
}

function event(seq: number, prev: number, name = "page.updated"): unknown {
  return {
    type: "event",
    seq,
    prev,
    at: AT,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    actor: { kind: "user", id: USER },
    event: name,
    pageId: PAGE,
    version: 2,
    changed: { title: "Roadmap 2027" },
  };
}

function isHello(message: WsClientMessage): message is Extract<WsClientMessage, { type: "hello" }> {
  return message.type === "hello";
}

function hellosOf(ws: FakeWebSocket): HelloFrame[] {
  return ws.sent
    .map((raw) => WsClientMessage.parse(JSON.parse(raw)))
    .filter(isHello)
    .map((message) => ({
      type: "hello",
      protocol: message.protocol,
      workspaceId: message.workspaceId,
      since: message.since,
      epoch: message.epoch,
    }));
}

function open(options: Partial<SocketOptions> = {}): { socket: Socket; ws: FakeWebSocket } {
  const socket = createSocket({ ...OPTIONS, ...options });
  const ws = FakeWebSocket.instances.at(-1)!;
  ws.open();
  return { socket, ws };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createSocket", () => {
  it("backs off from 1 s and never waits more than 30 s", () => {
    const delays: number[] = [];
    createSocket({
      ...OPTIONS,
      setTimeout: (fn, ms) => {
        delays.push(ms);
        return globalThis.setTimeout(fn, ms);
      },
    });

    const expected = [1000, 2000, 4000, 8000, 16000, 30_000, 30_000];
    for (const delay of expected) {
      FakeWebSocket.instances.at(-1)!.closeWith(1006);
      expect(delays.at(-1)).toBe(delay);
      vi.advanceTimersByTime(delay);
    }

    expect(delays).toEqual(expected);
    expect(delays.every((delay) => delay <= 30_000)).toBe(true);
  });

  it("does not re-hello while prev matches the tracked seq", () => {
    const { ws } = open();

    expect(ws.url).toBe(`ws://test/ws?account=0&user=${USER}`);
    ws.receive(caughtUp(4));
    ws.receive(event(5, 4));
    ws.receive(event(9, 5));

    const hellos = hellosOf(ws);
    expect(hellos).toHaveLength(1);
    expect(hellos[0]).toEqual({ type: "hello", protocol: PROTOCOL, workspaceId: WORKSPACE, since: null, epoch: null });
  });

  it("re-hellos with since = lastSeq when an event's prev does not match", () => {
    const { ws } = open();
    ws.receive(caughtUp(5));
    ws.receive(event(7, 7));

    const hellos = hellosOf(ws);
    expect(hellos).toHaveLength(2);
    expect(hellos[1]).toEqual({ type: "hello", protocol: PROTOCOL, workspaceId: WORKSPACE, since: 5, epoch: "e1" });
  });

  it("notifies onReset and drops the cursor", () => {
    const { socket, ws } = open();
    const resets = vi.fn();
    socket.onReset(resets);
    ws.receive(caughtUp(9));
    ws.receive(event(10, 9));

    ws.receive({ type: "reset", reason: "access_changed" });

    expect(resets).toHaveBeenCalledTimes(1);
    // The server replays from the start on this connection, so the reset itself does not re-hello.
    expect(hellosOf(ws)).toHaveLength(1);

    ws.closeWith(1006);
    vi.advanceTimersByTime(1000);
    const next = FakeWebSocket.instances.at(-1)!;
    next.open();
    expect(hellosOf(next)[0]).toEqual({
      type: "hello",
      protocol: PROTOCOL,
      workspaceId: WORKSPACE,
      since: null,
      epoch: null,
    });
  });

  it("stops reconnecting after upgrade_required", () => {
    const { socket, ws } = open();
    const statuses: string[] = [];
    socket.onStatus((status) => statuses.push(status));

    ws.receive({ type: "upgrade_required", minProtocol: 2 });

    expect(statuses.at(-1)).toBe("upgrade-required");
    ws.closeWith(4426);
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("ignores unknown message types and logs each type once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { socket, ws } = open();
    const events: SocketEvent[] = [];
    socket.subscribe((received) => events.push(received));

    ws.receive({ type: "future.message", payload: 1 });
    ws.receive({ type: "future.message", payload: 2 });
    ws.receive(event(6, 5, "page.archived"));

    expect(events).toHaveLength(0);
    const warned = warn.mock.calls.map((call) => String(call[0]));
    expect(warned.filter((line) => line.includes("future.message"))).toHaveLength(1);
    expect(warned.filter((line) => line.includes("page.archived"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("advances the cursor past an unknown event without re-hello or dispatch", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { socket, ws } = open();
    const events: SocketEvent[] = [];
    socket.subscribe((received) => events.push(received));

    ws.receive(caughtUp(4));
    ws.receive(event(5, 4));
    ws.receive(event(6, 5, "page.archived"));
    ws.receive(event(7, 6));

    expect(events.map((received) => received.seq)).toEqual([5, 7]);
    expect(hellosOf(ws)).toHaveLength(1);
    warn.mockRestore();
  });

  it("delivers notices to onNotice, fires onCaughtUp, ignores unknown notices, and keeps seq tracking intact", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { socket, ws } = open();
    const notices: SocketNotice[] = [];
    const caughtUps = vi.fn();
    const events: SocketEvent[] = [];

    const unsubNotice = socket.onNotice((notice) => notices.push(notice));
    const unsubCaughtUp = socket.onCaughtUp(caughtUps);
    socket.subscribe((received) => events.push(received));

    ws.receive(caughtUp(4));
    expect(caughtUps).toHaveBeenCalledTimes(1);

    const notifId = NotificationId.parse("01950000-0000-7000-8000-000000000c01");
    ws.receive({ type: "notice", notice: "notification.created", workspaceId: WORKSPACE, notificationId: notifId });
    ws.receive({ type: "notice", notice: "notification.read", workspaceId: WORKSPACE, ids: [notifId], unreadCount: 0 });
    ws.receive({ type: "notice", notice: "future.notice", workspaceId: WORKSPACE });

    expect(notices).toEqual([
      { type: "notice", notice: "notification.created", workspaceId: WORKSPACE, notificationId: notifId },
      { type: "notice", notice: "notification.read", workspaceId: WORKSPACE, ids: [notifId], unreadCount: 0 },
    ]);

    // Seq tracking is unaffected by notices: event(5, 4) chains cleanly without re-hello.
    ws.receive(event(5, 4));
    expect(events).toHaveLength(1);
    expect(hellosOf(ws)).toHaveLength(1);

    // Gap after a notice still triggers re-hello with since = 5.
    ws.receive({ type: "notice", notice: "notification.created", workspaceId: WORKSPACE, notificationId: notifId });
    ws.receive(event(7, 7));
    expect(hellosOf(ws)).toHaveLength(2);
    expect(hellosOf(ws)[1]?.since).toBe(5);

    unsubNotice();
    unsubCaughtUp();
    ws.receive(caughtUp(8));
    ws.receive({ type: "notice", notice: "notification.created", workspaceId: WORKSPACE, notificationId: notifId });
    expect(caughtUps).toHaveBeenCalledTimes(1);
    expect(notices).toHaveLength(3);
    warn.mockRestore();
  });

  it("replaces a half-open socket 10 s after an unanswered ping and ignores its late close", () => {
    const { ws } = open();
    ws.receive(caughtUp(3));
    vi.advanceTimersByTime(25_000);
    ws.receive({ type: "pong" });
    vi.advanceTimersByTime(25_000);
    expect(FakeWebSocket.instances).toHaveLength(1);

    vi.advanceTimersByTime(10_000 + 1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const next = FakeWebSocket.instances[1]!;
    next.open();
    ws.closeWith(1006);
    vi.advanceTimersByTime(1_000);

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(hellosOf(next)[0]?.since).toBe(3);
  });

  it("probes on wake, reconnects at once on online, and stops listening when closed", () => {
    const view = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("window", view);
    vi.stubGlobal("document", doc);
    const { socket, ws } = open();

    vi.setSystemTime(Date.now() + 60_000);
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(ws.sent.map((raw) => WsClientMessage.parse(JSON.parse(raw)).type)).toEqual(["hello", "ping"]);

    ws.closeWith(1006);
    view.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.instances).toHaveLength(2);

    socket.close();
    view.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});
