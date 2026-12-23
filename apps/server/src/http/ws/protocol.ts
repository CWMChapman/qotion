import { PROTOCOL, WsClientMessage, type TeamId, type WorkspaceId } from "@tn/core/contracts";
import { installEpoch, maxSeq, readActivityBySeq, readActivitySince, readSeqAt } from "../../db/activity-replay.ts";
import type { Db } from "../../db/client.ts";
import type { WorkspaceAccess } from "../../modules/workspaces/index.ts";
import type { WsFanout, WsLogger } from "./fanout.ts";
import { projectEvent } from "./project.ts";
import type { WsConnection, WsRegistry } from "./registry.ts";

const HELLO_MIN_INTERVAL_MS = 2_000;
const HELLO_WINDOW_MS = 60_000;
const HELLO_MAX_PER_MIN = 10;
const INBOUND_WINDOW_MS = 10_000;
const INBOUND_MAX_PER_10S = 20;
const REPLAY_LIMIT = 10_000;
const REPLAY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface WsProtocolDeps {
  db: Pick<Db, "orm">;
  access: Pick<WorkspaceAccess, "accessFacts" | "readablePageTeamIds">;
  registry: WsRegistry;
  fanout: WsFanout;
  now: () => Date;
  log: WsLogger;
}

type HelloMessage = Extract<WsClientMessage, { type: "hello" }>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function checkInboundBudget(conn: WsConnection, nowMs: number): boolean {
  const cutoff = nowMs - INBOUND_WINDOW_MS;
  conn.inboundTimestampsMs = conn.inboundTimestampsMs.filter((t) => t >= cutoff);
  conn.inboundTimestampsMs.push(nowMs);
  return conn.inboundTimestampsMs.length <= INBOUND_MAX_PER_10S;
}

function checkHelloBudget(conn: WsConnection, nowMs: number): boolean {
  if (conn.lastHelloAtMs !== null && nowMs - conn.lastHelloAtMs < HELLO_MIN_INTERVAL_MS) return false;
  const cutoff = nowMs - HELLO_WINDOW_MS;
  conn.helloTimestampsMs = conn.helloTimestampsMs.filter((t) => t >= cutoff);
  if (conn.helloTimestampsMs.length >= HELLO_MAX_PER_MIN) return false;
  conn.lastHelloAtMs = nowMs;
  conn.helloTimestampsMs.push(nowMs);
  return true;
}

async function validateSince(opts: {
  deps: WsProtocolDeps;
  hello: HelloMessage;
  currentMax: number;
  epoch: string;
  nowMs: number;
}): Promise<"epoch" | "server" | "too_far" | null> {
  const { deps, hello, currentMax, epoch, nowMs } = opts;
  if (hello.epoch !== null && hello.epoch !== epoch) return "epoch";
  if (hello.since === null) return null;
  if (hello.since > currentMax) return "server";
  if (hello.since > 0) {
    const sinceAt = await readSeqAt(deps.db, hello.workspaceId, hello.since);
    if (sinceAt !== null && nowMs - sinceAt.getTime() > REPLAY_MAX_AGE_MS) return "too_far";
  }
  return null;
}

async function replayAndCatchUp(opts: {
  deps: WsProtocolDeps;
  conn: WsConnection;
  hello: HelloMessage;
  visibleTeams: readonly TeamId[];
  currentMax: number;
  epoch: string;
}): Promise<void> {
  const { deps, conn, hello, visibleTeams, currentMax, epoch } = opts;
  if (hello.since === null) {
    conn.lastSent = currentMax;
    conn.send({ type: "caught_up", seq: currentMax, epoch });
    return;
  }
  const rows = await readActivitySince(deps.db, {
    workspaceId: hello.workspaceId,
    since: hello.since,
    teamIds: visibleTeams,
    limit: REPLAY_LIMIT + 1,
  });
  if (conn.closed) return;
  if (rows.length > REPLAY_LIMIT) {
    conn.send({ type: "reset", reason: "too_far" });
    return;
  }
  let lastSent = hello.since;
  for (const row of rows) {
    const projected = projectEvent(row, conn.visibleTeamIds, {
      prev: lastSent,
      includeClientMutationId: row.actorKind !== "system" && row.actorId === conn.userId,
      onInvalid: (err) => deps.log.warn({ err, seq: row.seq }, "ws: unparseable stored event"),
    });
    if (projected !== null) {
      conn.send(projected);
      lastSent = row.seq;
    }
  }
  const caughtUpSeq = Math.max(lastSent, currentMax);
  conn.lastSent = caughtUpSeq;
  conn.send({ type: "caught_up", seq: caughtUpSeq, epoch });
}

async function flushReplayBuffer(deps: WsProtocolDeps, conn: WsConnection, workspaceId: WorkspaceId): Promise<void> {
  const buffered = conn.replayBuffer;
  conn.replayBuffer = [];
  conn.replaying = false;
  if (conn.closed) return;
  for (const seq of buffered) {
    if (seq <= conn.lastSent) continue;
    const row = await readActivityBySeq(deps.db, workspaceId, seq);
    if (row !== null) deps.fanout.deliverRow(conn, row);
  }
}

async function handleHello(opts: {
  deps: WsProtocolDeps;
  conn: WsConnection;
  hello: HelloMessage;
  nowMs: number;
}): Promise<void> {
  const { deps, conn, hello, nowMs } = opts;
  if (!checkHelloBudget(conn, nowMs)) {
    conn.close(4429, "Rate limit exceeded");
    deps.registry.remove(conn);
    return;
  }
  const subject = { userId: conn.userId, workspaceId: hello.workspaceId };
  const facts = await deps.access.accessFacts(subject);
  if (conn.closed) return;
  if (facts.membership === null) {
    conn.close(4403, "Forbidden");
    deps.registry.remove(conn);
    return;
  }
  const visibleTeams = await deps.access.readablePageTeamIds(subject);
  if (conn.closed) return;

  conn.replaying = true;
  conn.replayBuffer = [];
  deps.registry.joinWorkspace(conn, hello.workspaceId, visibleTeams);

  try {
    const [epoch, currentMax] = await Promise.all([installEpoch(deps.db), maxSeq(deps.db, hello.workspaceId)]);
    if (conn.closed) return;
    const resetReason = await validateSince({ deps, hello, currentMax, epoch, nowMs });
    if (conn.closed) return;
    if (resetReason !== null) {
      conn.send({ type: "reset", reason: resetReason });
      return;
    }
    await replayAndCatchUp({ deps, conn, hello, visibleTeams, currentMax, epoch });
  } finally {
    await flushReplayBuffer(deps, conn, hello.workspaceId);
  }
}

export async function handleWsMessage(deps: WsProtocolDeps, conn: WsConnection, rawText: string): Promise<void> {
  const nowMs = deps.now().getTime();
  conn.lastActivityAtMs = nowMs;
  if (!checkInboundBudget(conn, nowMs)) {
    conn.close(4429, "Rate limit exceeded");
    deps.registry.remove(conn);
    return;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    conn.send({ type: "error", code: "VALIDATION_FAILED" });
    return;
  }
  if (isRecord(raw) && raw["type"] === "hello" && typeof raw["protocol"] === "number" && raw["protocol"] < PROTOCOL) {
    conn.send({ type: "upgrade_required", minProtocol: PROTOCOL });
    conn.close(4426, "Upgrade required");
    deps.registry.remove(conn);
    return;
  }
  const parsed = WsClientMessage.safeParse(raw);
  if (!parsed.success) {
    conn.send({ type: "error", code: "VALIDATION_FAILED" });
    return;
  }
  if (parsed.data.type === "ping") {
    conn.send({ type: "pong" });
    return;
  }
  await handleHello({ deps, conn, hello: parsed.data, nowMs });
}
