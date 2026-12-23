import {
  NotifyEmailV1,
  UserId,
} from "@tn/core/contracts";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import type { JobSpec } from "../../../infra/jobs/port.ts";
import type { Mailer } from "../../../infra/mail/port.ts";
import { hasEmail } from "../fanout/gates.ts";
import { renderAssignedEmail } from "../emails/assigned.ts";
import { renderCommentEmail } from "../emails/comment.ts";
import { renderJoinRequestEmail } from "../emails/join-request.ts";
import type { RenderedEmail } from "../emails/layout.ts";
import { renderMentionEmail } from "../emails/mention.ts";
import { renderStatusChangeEmail } from "../emails/status-change.ts";
import { getEffectivePrefs } from "../prefs/public.ts";
import { notifications } from "../tables.ts";
import type { DeliveryLogger } from "./push.ts";
import {
  buildAbsoluteDeepLink,
  renderNotificationDelivery,
  type DeliveryRenderDeps,
  type RenderedNotificationDelivery,
} from "./render.ts";
import { levelAllows, selectNotification } from "./row.ts";
import { throttleLogDue, underCap } from "./throttle.ts";

export interface DeliveryUserRecord {
  id: UserId;
  name: string;
  email: string;
  emailVerified: boolean;
}

export interface NotifyEmailDeps extends Omit<DeliveryRenderDeps, "getUsersByIds"> {
  db: Pick<Db, "orm">;
  mailer: Pick<Mailer, "send">;
  getUsersByIds: (db: Pick<Db, "orm">, ids: readonly UserId[]) => Promise<DeliveryUserRecord[]>;
  now: () => Date;
  log?: DeliveryLogger;
}

type DeliveryEmail = { email: RenderedEmail; tag: "mention" | "comment" | "status" | "join-request" | "assigned" };

async function renderTeamRequestEmail({ item, workspaceName }: RenderedNotificationDelivery, link: string): Promise<DeliveryEmail> {
  const teamName = item.team?.name ?? "a teamspace";
  const email = await renderJoinRequestEmail({ workspaceName, actorName: item.actor?.name ?? null, teamName, link });
  return { email, tag: "join-request" };
}

async function renderStatusEmail({ item, workspaceName }: RenderedNotificationDelivery, link: string): Promise<DeliveryEmail> {
  const email = await renderStatusChangeEmail({
    workspaceName,
    actorName: item.actor?.name ?? null,
    pageTitle: item.page?.title ?? "",
    propertyName: item.statusChange?.propertyName ?? "Status",
    fromLabel: item.statusChange?.from ?? null,
    toLabel: item.statusChange?.to ?? "(empty)",
    link,
  });
  return { email, tag: "status" };
}

async function renderEmailForDelivery(rendered: RenderedNotificationDelivery, link: string): Promise<DeliveryEmail> {
  const { item, workspaceName } = rendered;
  const actorName = item.actor?.name ?? null;
  const pageTitle = item.page?.title ?? "";

  if (item.type === "team_join_request") return renderTeamRequestEmail(rendered, link);

  if (item.type === "person_assigned") {
    const email = await renderAssignedEmail({ workspaceName, actorName, pageTitle, propertyName: item.assignment?.propertyName ?? "Person", link });
    return { email, tag: "assigned" };
  }

  if (item.type === "mention") {
    const email = await renderMentionEmail({
      workspaceName,
      actorName,
      pageTitle,
      excerpt: item.excerpt,
      link,
    });
    return { email, tag: "mention" };
  }

  if (item.type === "comment") {
    const email = await renderCommentEmail({
      workspaceName,
      actorName,
      pageTitle,
      excerpt: item.excerpt,
      link,
    });
    return { email, tag: "comment" };
  }

  return renderStatusEmail(rendered, link);
}

/** Job handler for `notify-email`: re-checks prefs, access, source, verified email and cap before sending. */
export function notifyEmailJob(deps: NotifyEmailDeps): JobSpec<NotifyEmailV1> {
  return {
    name: "notify-email",
    schema: NotifyEmailV1,
    handler: async (payload) => {
      const found = await selectNotification(deps.db, payload.notificationId);
      if (found === null || found.record.emailedAt !== null) return;
      const { row } = found;
      // Checked here too, so that a job enqueued some other way never sends a template that does not fit.
      if (!hasEmail(row.type)) return;

      const prefs = await getEffectivePrefs(deps.db, { userId: row.userId, workspaceId: row.workspaceId });
      if (!levelAllows(prefs.email, prefs.muted, row.type)) return;

      const rendered = await renderNotificationDelivery(deps.db, deps, row);
      if (rendered === null) return;

      const [recipient] = await deps.getUsersByIds(deps.db, [row.userId]);
      if (recipient === undefined || !recipient.emailVerified) return;

      const now = deps.now();
      const allowedByCap = await underCap(deps.db, {
        userId: row.userId,
        actorId: rendered.payload.actorId,
        channel: "email",
        now,
      });
      if (!allowedByCap) {
        if (throttleLogDue(`${row.userId}:email`, now)) {
          deps.log?.info?.({ userId: row.userId, channel: "email" }, "notification delivery throttled");
        }
        return;
      }

      const link = buildAbsoluteDeepLink(deps.appUrl, { notificationId: row.id, userId: row.userId });
      const { email, tag } = await renderEmailForDelivery(rendered, link);

      await deps.mailer.send({
        to: recipient.email,
        subject: email.subject,
        text: email.text,
        html: email.html,
        tag,
      });

      await deps.db.orm
        .update(notifications)
        .set({ emailedAt: now })
        .where(and(eq(notifications.id, row.id), isNull(notifications.emailedAt)));
    },
  };
}
