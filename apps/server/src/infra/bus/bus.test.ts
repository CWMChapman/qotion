import { afterAll, describe, expect, it } from "vitest";
import { NOTICE_READ_IDS_MAX, NotificationId, UserId, WorkspaceId } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { newId } from "../../ids.ts";
import { createInProcessBus } from "./inprocess.ts";
import { noticeCreated, noticeRead } from "./notices.ts";
import { createPgNotifyBus } from "./pg-notify.ts";
import { isNoticeMessage, type Bus, type BusMessage } from "./port.ts";

function makeMessage(workspaceId: WorkspaceId, event: Record<string, unknown> | null = null): BusMessage {
  return {
    workspaceId,
    teamId: null,
    seq: 1,
    activityId: newId(),
    verb: "note.created",
    targetType: "note",
    targetId: newId(),
    actorId: newId(),
    actorKind: "user",
    clientMutationId: newId(),
    at: "2026-12-09T00:00:00.000Z",
    event,
  };
}

describe.each([
  { name: "inprocess", create: () => createInProcessBus() },
  {
    name: "pg-notify",
    create: () => createPgNotifyBus({ pool: getTestDb().pool, channel: "tn_bus_test" }),
  },
])("bus ($name)", ({ create }) => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("delivers messages only to subscribers of the matching workspace", async () => {
    const bus: Bus = create();
    try {
      const wsA = WorkspaceId.parse(newId());
      const wsB = WorkspaceId.parse(newId());
      const receivedA: BusMessage[] = [];
      const receivedB: BusMessage[] = [];

      const gotA = new Promise<void>((resolve) => {
        bus.subscribe(wsA, (msg) => {
          receivedA.push(msg);
          resolve();
        });
      });
      bus.subscribe(wsB, (msg) => {
        receivedB.push(msg);
      });

      const msgA = makeMessage(wsA);
      bus.publish(msgA);
      await gotA;

      expect(receivedA).toEqual([msgA]);
      expect(receivedB).toEqual([]);
    } finally {
      await bus.close();
    }
  });

  it("stops delivering after unsubscribe", async () => {
    const bus: Bus = create();
    try {
      const ws = WorkspaceId.parse(newId());
      const received: BusMessage[] = [];

      let resolveFirst: (() => void) | undefined;
      const first = new Promise<void>((resolve) => {
        resolveFirst = resolve;
      });
      const unsub = bus.subscribe(ws, (msg) => {
        received.push(msg);
        resolveFirst?.();
      });

      const msg1 = makeMessage(ws);
      bus.publish(msg1);
      await first;
      unsub();

      const gotSecond = new Promise<void>((resolve) => {
        bus.subscribe(ws, () => resolve());
      });
      bus.publish(makeMessage(ws));
      await gotSecond;

      expect(received).toEqual([msg1]);
    } finally {
      await bus.close();
    }
  });

  it("throws synchronously when payload reaches the 8000-byte NOTIFY limit", async () => {
    const bus: Bus = create();
    try {
      const ws = WorkspaceId.parse(newId());
      const big = makeMessage(ws, { pad: "x".repeat(8_000) });
      expect(() => bus.publish(big)).toThrow();
    } finally {
      await bus.close();
    }
  });

  it("round-trips noticeCreated and noticeRead messages for matching workspace", async () => {
    const bus: Bus = create();
    try {
      const ws = WorkspaceId.parse(newId());
      const userId = UserId.parse(newId());
      const notifId = NotificationId.parse(newId());
      const received: BusMessage[] = [];
      let resolveTwo!: () => void;
      const gotTwo = new Promise<void>((resolve) => {
        resolveTwo = resolve;
      });
      bus.subscribe(ws, (msg) => {
        received.push(msg);
        if (received.length === 2) resolveTwo();
      });

      const created = noticeCreated({ id: notifId, workspaceId: ws, userId });
      const read = noticeRead({ workspaceId: ws, userId, ids: [notifId], unreadCount: 0 });
      bus.publish(created);
      bus.publish(read);
      await gotTwo;

      expect(received).toHaveLength(2);
      expect(received).toEqual(expect.arrayContaining([created, read]));
      expect(received.every(isNoticeMessage)).toBe(true);
    } finally {
      await bus.close();
    }
  });
});

describe("notice builders", () => {
  it("builds notification.created and notification.read and rejects >100 ids", () => {
    const ws = WorkspaceId.parse(newId());
    const userId = UserId.parse(newId());
    const notifId = NotificationId.parse(newId());

    const created = noticeCreated({ id: notifId, workspaceId: ws, userId });
    expect(isNoticeMessage(created)).toBe(true);
    expect(created).toEqual({
      kind: "notice",
      workspaceId: ws,
      recipientUserId: userId,
      notice: "notification.created",
      notificationId: notifId,
    });

    const readAll = noticeRead({ workspaceId: ws, userId, ids: "all", unreadCount: 3 });
    expect(readAll).toEqual({
      kind: "notice",
      workspaceId: ws,
      recipientUserId: userId,
      notice: "notification.read",
      ids: "all",
      unreadCount: 3,
    });

    const tooMany = Array.from({ length: NOTICE_READ_IDS_MAX + 1 }, () => NotificationId.parse(newId()));
    expect(() => noticeRead({ workspaceId: ws, userId, ids: tooMany, unreadCount: 0 })).toThrow();
  });
});

describe("bus (pg-notify) listener liveness", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("re-listens after its connection is killed and keeps delivering", async () => {
    const pool = getTestDb().pool;
    const channel = `tn_bus_live_${newId().replaceAll("-", "").slice(0, 12)}`;
    let reconnected!: () => void;
    const back = new Promise<void>((resolve) => {
      reconnected = resolve;
    });
    const quiet = { error: () => undefined };
    const bus = createPgNotifyBus({
      pool,
      channel,
      logger: quiet,
      onReconnected: () => reconnected(),
      reconnectDelayMs: { min: 20, max: 100 },
    });
    try {
      const ws = WorkspaceId.parse(newId());
      const got: BusMessage[] = [];
      let first!: () => void;
      const firstSeen = new Promise<void>((resolve) => {
        first = resolve;
      });
      let second!: () => void;
      const secondSeen = new Promise<void>((resolve) => {
        second = resolve;
      });
      bus.subscribe(ws, (msg) => {
        got.push(msg);
        if (got.length === 1) first();
        else second();
      });
      bus.publish(makeMessage(ws));
      await firstSeen;

      const killed = await pool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE pid <> pg_backend_pid() AND datname = current_database()
           AND query LIKE $1`,
        [`LISTEN "${channel}"%`],
      );
      expect(killed.rowCount).toBe(1);
      await back;

      bus.publish(makeMessage(ws));
      await secondSeen;
      expect(got).toHaveLength(2);
    } finally {
      await bus.close();
    }
  }, 15_000);
});
