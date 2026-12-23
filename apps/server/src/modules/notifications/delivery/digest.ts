import {
  DailyDigestTickV1,
  DailyDigestV1,
  DayKey,
  UserId,
  WorkspaceId,
  type NotificationItem,
} from "@tn/core/contracts";
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import { runInTx, type WriteTx } from "../../../db/tx.ts";
import type { Jobs, JobSpec } from "../../../infra/jobs/port.ts";
import type { Mailer } from "../../../infra/mail/port.ts";
import { renderDigestEmail, type DigestItem } from "../emails/digest.ts";
import { renderNotifications } from "../inbox/render.ts";
import type { NotificationRow } from "../inbox/repo.ts";
import { getEffectivePrefs, normalizeStoredPrefs } from "../prefs/public.ts";
import { digestRuns, notificationPrefs, notifications } from "../tables.ts";
import type { NotifyEmailDeps } from "./email.ts";
import { toNotificationRow } from "./row.ts";
import type { DeliveryLogger, NotifyPushDeps } from "./push.ts";
import { buildAbsoluteDeepLink } from "./render.ts";

const DIGEST_HOUR = 8;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export interface DailyDigestTickDeps {
  db: Db;
  jobs: Pick<Jobs, "enqueue">;
  now: () => Date;
  log?: DeliveryLogger;
}

export interface DailyDigestDeps extends Omit<NotifyEmailDeps, "db"> {
  db: Db;
  mailer: Pick<Mailer, "send">;
}

export type DeliveryDeps = Omit<NotifyPushDeps, "db"> & Omit<NotifyEmailDeps, "db"> & {
  db: Db;
};

function localHourAndDay(now: Date, zone: string): { hour: number; day: DayKey } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const year = byType.get("year") ?? "1970";
  const month = byType.get("month") ?? "01";
  const day = byType.get("day") ?? "01";
  const hour = Number(byType.get("hour") ?? "-1");
  return { hour, day: DayKey.parse(`${year}-${month}-${day}`) };
}

const TEAM_SUMMARIES: Partial<Record<NotificationItem["type"], string>> = {
  team_join_request: "asked to join",
  team_join_approved: "approved your request to join",
  team_added: "added you",
  role_changed: "changed your role",
};

function summarizeTeamItem(item: NotificationItem): string | null {
  const did = TEAM_SUMMARIES[item.type];
  return did === undefined ? null : `${item.actor?.name ?? "Someone"} ${did}`;
}

const summarizeAssigned = (item: NotificationItem): string => `${item.actor?.name ?? "Someone"} assigned you to ${item.page?.title || "Untitled"}`;

function summarizeInvite(item: NotificationItem): string {
  const name = item.invite?.name ?? "Someone";
  return `${name} ${item.type === "invite_accepted" ? "accepted" : "declined"} your invitation`;
}

function summarizeStatus(item: NotificationItem): string {
  return `Changed ${item.statusChange?.propertyName ?? "Status"} to ${item.statusChange?.to ?? "(empty)"}`;
}

function summarizeItem(item: NotificationItem): string | null {
  if (item.type === "invite_accepted" || item.type === "invite_declined") return summarizeInvite(item);
  if (item.type === "mention") {
    return item.actor === null ? "You were mentioned" : `${item.actor.name} mentioned you`;
  }
  if (item.type === "person_assigned") return summarizeAssigned(item);
  if (item.type === "comment") {
    return `${item.actor?.name ?? "Someone"} commented`;
  }
  if (item.type === "status_change") return summarizeStatus(item);
  return summarizeTeamItem(item);
}

async function processTickRow(
  deps: DailyDigestTickDeps,
  row: { workspaceId: string; userId: string; config: unknown },
  now: Date,
): Promise<void> {
  const prefs = normalizeStoredPrefs(row.config);
  if (prefs.muted || !prefs.digest) return;

  const { hour, day } = localHourAndDay(now, prefs.zone);
  if (hour !== DIGEST_HOUR) return;

  const workspaceId = WorkspaceId.parse(row.workspaceId);
  const userId = UserId.parse(row.userId);

  await runInTx(deps.db.pool, async (tx) => {
    await deps.jobs.enqueue(
      tx,
      "daily-digest",
      { v: 1, workspaceId, userId, day },
      { singletonKey: `digest:${workspaceId}:${userId}:${day}` },
    );
  });
}

/** Job handler for `daily-digest-tick`: schedules `daily-digest` for users whose local hour is 8. */
export function dailyDigestTickJob(deps: DailyDigestTickDeps): JobSpec<DailyDigestTickV1> {
  return {
    name: "daily-digest-tick",
    schema: DailyDigestTickV1,
    handler: async () => {
      const now = deps.now();
      const rows = await deps.db.orm
        .select({
          workspaceId: notificationPrefs.workspaceId,
          userId: notificationPrefs.userId,
          config: notificationPrefs.config,
        })
        .from(notificationPrefs);

      for (const row of rows) {
        try {
          await processTickRow(deps, row, now);
        } catch (err) {
          deps.log?.warn?.(
            { workspaceId: row.workspaceId, userId: row.userId, err: err instanceof Error ? err.message : String(err) },
            "daily-digest-tick failed for prefs row",
          );
        }
      }
    },
  };
}

interface DigestPayload {
  workspaceId: WorkspaceId;
  userId: UserId;
  day: DayKey;
}

interface DigestJob extends DigestPayload {
  now: Date;
}

interface DigestScope {
  workspaceId: WorkspaceId;
  userId: UserId;
  rows: NotificationRow[];
}

async function loadDigestRows(tx: WriteTx, payload: DigestPayload, now: Date): Promise<NotificationRow[]> {
  const since = new Date(now.getTime() - TWENTY_FOUR_HOURS_MS);
  const rawRows = await tx.orm
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.workspaceId, payload.workspaceId),
        eq(notifications.userId, payload.userId),
        isNull(notifications.readAt),
        isNull(notifications.archivedAt),
        gte(notifications.createdAt, since),
        lte(notifications.createdAt, now),
      ),
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id));
  return rawRows.map(toNotificationRow);
}

async function buildDigestItems(
  deps: DailyDigestDeps,
  txDb: { orm: WriteTx["orm"] },
  scope: DigestScope,
): Promise<DigestItem[]> {
  const renderedMap = await renderNotifications(txDb, deps, { ...scope, withInvites: true });
  const digestItems: DigestItem[] = [];
  for (const r of scope.rows) {
    const item = renderedMap.get(r.id);
    if (item === undefined || item.type === "unknown") continue;
    digestItems.push({
      pageTitle: item.page?.title ?? item.team?.name ?? "",
      summary: summarizeItem(item),
      link: buildAbsoluteDeepLink(deps.appUrl, { notificationId: r.id, userId: scope.userId }),
    });
  }
  return digestItems;
}

/** Runs inside the claim transaction: the `digest_runs` insert happens first, then re-checks and send. */
async function sendDigestInTx(deps: DailyDigestDeps, tx: WriteTx, job: DigestJob): Promise<void> {
  const { now, ...payload } = job;
  const txDb = { orm: tx.orm };
  const ws = await deps.getWorkspaceRow(txDb, payload.workspaceId);
  if (ws === null) return;

  const claimed = await tx.orm
    .insert(digestRuns)
    .values({
      workspaceId: payload.workspaceId,
      userId: payload.userId,
      day: payload.day,
      sentAt: now,
    })
    .onConflictDoNothing({ target: [digestRuns.workspaceId, digestRuns.userId, digestRuns.day] })
    .returning({ day: digestRuns.day });
  if (claimed.length === 0) return;

  const prefs = await getEffectivePrefs(txDb, { userId: payload.userId, workspaceId: payload.workspaceId });
  if (prefs.muted || !prefs.digest) return;

  const [recipient] = await deps.getUsersByIds(txDb, [payload.userId]);
  if (recipient === undefined || !recipient.emailVerified) return;

  const rows = await loadDigestRows(tx, payload, now);
  if (rows.length === 0) return;

  const digestItems = await buildDigestItems(deps, txDb, { ...payload, rows });
  if (digestItems.length === 0) return;

  const email = await renderDigestEmail({ workspaceName: ws.name, items: digestItems });
  await deps.mailer.send({
    to: recipient.email,
    subject: email.subject,
    text: email.text,
    html: email.html,
    tag: "digest",
  });
}

/** Job handler for `daily-digest`: claims `digest_runs` row first, re-checks access, sends if non-empty. */
export function dailyDigestJob(deps: DailyDigestDeps): JobSpec<DailyDigestV1> {
  return {
    name: "daily-digest",
    schema: DailyDigestV1,
    handler: async (payload) => {
      const now = deps.now();
      await runInTx(deps.db.pool, (tx) => sendDigestInTx(deps, tx, { ...payload, now }));
    },
  };
}
