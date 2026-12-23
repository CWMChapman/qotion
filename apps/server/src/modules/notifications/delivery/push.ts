import {
  NotifyPushV1,
  parsePushMessage,
  type PushMessage,
} from "@tn/core/contracts";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import type { Auth } from "../../../infra/auth/port.ts";
import type { JobSpec } from "../../../infra/jobs/port.ts";
import { isAllowedPushEndpoint } from "../../../infra/push/allowlist.ts";
import type { Push } from "../../../infra/push/port.ts";
import { getEffectivePrefs } from "../prefs/public.ts";
import {
  bumpFailure,
  deleteById,
  listSubscriptionsForUser,
  markSuccess,
  type PushSubscriptionRow,
} from "../push-subscriptions/public.ts";
import { notifications } from "../tables.ts";
import { levelAllows, selectNotification } from "./row.ts";
import { renderNotificationDelivery, type DeliveryRenderDeps } from "./render.ts";
import { throttleLogDue, underCap } from "./throttle.ts";

const PUSH_CONCURRENCY = 4;
const PUSH_BUDGET_MS = 30_000;
const MAX_FAILURE_COUNT = 5;

export interface DeliveryLogger {
  info?(obj: Record<string, unknown>, msg?: string): void;
  warn?(obj: Record<string, unknown>, msg?: string): void;
}

export interface NotifyPushDeps extends DeliveryRenderDeps {
  db: Pick<Db, "orm">;
  push: Pick<Push, "enabled" | "send">;
  auth: Pick<Auth, "isSessionValid">;
  now: () => Date;
  log?: DeliveryLogger;
  budgetMs?: number;
}

async function deliverToSubscription(
  deps: NotifyPushDeps,
  sub: PushSubscriptionRow,
  opts: { message: PushMessage; now: Date },
): Promise<boolean> {
  const validSession = await deps.auth.isSessionValid(sub.sessionId);
  if (!validSession) {
    await deleteById(deps.db.orm, sub.id);
    return false;
  }
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    await deleteById(deps.db.orm, sub.id);
    return false;
  }

  const res = await deps.push.send(
    {
      userId: sub.userId,
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth },
    },
    opts.message,
  );

  if (res.gone) {
    await deleteById(deps.db.orm, sub.id);
    return false;
  }
  if (res.ok) {
    await markSuccess(deps.db.orm, sub.id, opts.now);
    return true;
  }
  const failures = await bumpFailure(deps.db.orm, sub.id);
  if (failures !== null && failures >= MAX_FAILURE_COUNT) {
    await deleteById(deps.db.orm, sub.id);
  }
  return false;
}

async function sendWithConcurrency(
  deps: NotifyPushDeps,
  subs: readonly PushSubscriptionRow[],
  opts: { message: PushMessage; now: Date },
): Promise<boolean> {
  const deadline = Date.now() + (deps.budgetMs ?? PUSH_BUDGET_MS);
  let cursor = 0;
  let anySent = false;
  let budgetExhausted = false;

  async function worker(): Promise<void> {
    for (;;) {
      if (Date.now() >= deadline) {
        budgetExhausted = true;
        return;
      }
      const index = cursor++;
      const sub = subs[index];
      if (sub === undefined) return;
      const sent = await deliverToSubscription(deps, sub, opts);
      if (sent) anySent = true;
    }
  }

  const workerCount = Math.min(PUSH_CONCURRENCY, subs.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (budgetExhausted) {
    deps.log?.warn?.({ total: subs.length, processed: cursor }, "push delivery budget exhausted");
  }
  return anySent;
}

/** Job handler for `notify-push`: re-checks prefs, access, source, session, allowlist and cap before sending. */
export function notifyPushJob(deps: NotifyPushDeps): JobSpec<NotifyPushV1> {
  return {
    name: "notify-push",
    schema: NotifyPushV1,
    handler: async (payload) => {
      if (!deps.push.enabled) return;

      const found = await selectNotification(deps.db, payload.notificationId);
      if (found === null || found.record.pushedAt !== null) return;
      const { row } = found;

      const prefs = await getEffectivePrefs(deps.db, { userId: row.userId, workspaceId: row.workspaceId });
      if (!levelAllows(prefs.push, prefs.muted, row.type)) return;

      const rendered = await renderNotificationDelivery(deps.db, deps, row);
      if (rendered === null) return;

      const now = deps.now();
      const allowedByCap = await underCap(deps.db, {
        userId: row.userId,
        actorId: rendered.payload.actorId,
        channel: "push",
        now,
      });
      if (!allowedByCap) {
        if (throttleLogDue(`${row.userId}:push`, now)) {
          deps.log?.info?.({ userId: row.userId, channel: "push" }, "notification delivery throttled");
        }
        return;
      }

      const subs = await listSubscriptionsForUser(deps.db.orm, row.userId);
      if (subs.length === 0) return;

      const message = parsePushMessage({
        v: 1,
        title: rendered.title,
        body: rendered.body,
        url: rendered.url,
        tag: row.id,
        notificationId: row.id,
      });

      const anySent = await sendWithConcurrency(deps, subs, { message, now });
      if (anySent) {
        await deps.db.orm
          .update(notifications)
          .set({ pushedAt: now })
          .where(and(eq(notifications.id, row.id), isNull(notifications.pushedAt)));
      }
    },
  };
}
