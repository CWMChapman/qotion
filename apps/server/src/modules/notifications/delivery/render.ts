import {
  isSameOriginPath,
  NotificationPayload,
  type NotificationItem,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { renderNotifications, type InboxRenderDeps } from "../inbox/render.ts";
import type { NotificationRow } from "../inbox/repo.ts";

const PUSH_TITLE_MAX = 120;
const PUSH_BODY_MAX = 240;

export interface DeliveryRenderDeps extends InboxRenderDeps {
  appUrl: string;
}

export interface RenderedNotificationText {
  title: string;
  body: string;
  url: string;
  excerpt: string | null;
  workspaceName: string;
}

export interface RenderedNotificationDelivery extends RenderedNotificationText {
  item: NotificationItem;
  payload: NotificationPayload;
}

function isValidDeepLink(path: string, appUrl: string): boolean {
  if (!isSameOriginPath(path)) return false;
  try {
    const base = new URL(appUrl);
    const resolved = new URL(path, base);
    return resolved.origin === base.origin;
  } catch {
    return false;
  }
}

function clip(text: string, max: number): string {
  return text.slice(0, max);
}

function formatMentionText(workspaceName: string, item: NotificationItem): { title: string; body: string } {
  const title =
    item.actor === null
      ? `${workspaceName}: You were mentioned in ${item.page?.title ?? ""}`
      : `${workspaceName}: ${item.actor.name} mentioned you`;
  return {
    title: clip(title, PUSH_TITLE_MAX),
    body: clip(item.excerpt ?? item.page?.title ?? "", PUSH_BODY_MAX),
  };
}

function formatCommentText(workspaceName: string, item: NotificationItem): { title: string; body: string } {
  const actorName = item.actor?.name ?? "Someone";
  return {
    title: clip(`${workspaceName}: ${actorName} commented`, PUSH_TITLE_MAX),
    body: clip(item.excerpt ?? item.page?.title ?? "", PUSH_BODY_MAX),
  };
}

function formatStatusText(workspaceName: string, item: NotificationItem): { title: string; body: string } {
  const actorName = item.actor?.name ?? "Someone";
  const propName = item.statusChange?.propertyName ?? "Status";
  const toLabel = item.statusChange?.to ?? "(empty)";
  return {
    title: clip(`${workspaceName}: ${actorName} updated ${item.page?.title ?? ""}`, PUSH_TITLE_MAX),
    body: clip(`Changed ${propName} to ${toLabel}`, PUSH_BODY_MAX),
  };
}

function formatTeamText(workspaceName: string, item: NotificationItem): { title: string; body: string } {
  const actorName = item.actor?.name ?? "Someone";
  const teamName = item.team?.name ?? "a teamspace";
  const bodies: Partial<Record<NotificationItem["type"], string>> = {
    team_join_request: `${actorName} asked to join ${teamName}`,
    team_join_approved: `${actorName} approved your request to join ${teamName}`,
    team_added: `${actorName} added you to ${teamName}`,
    role_changed: `${actorName} made you ${item.team?.role === "owner" ? "an owner" : "a member"} of ${teamName}`,
  };
  return {
    title: clip(`${workspaceName}: ${teamName}`, PUSH_TITLE_MAX),
    body: clip(bodies[item.type] ?? teamName, PUSH_BODY_MAX),
  };
}

function formatAssignedText(workspaceName: string, item: NotificationItem): { title: string; body: string } {
  const actorName = item.actor?.name ?? "Someone";
  return {
    title: clip(`${workspaceName}: ${actorName} assigned you to ${item.page?.title || "Untitled"}`, PUSH_TITLE_MAX),
    body: clip(item.assignment?.propertyName ?? item.page?.title ?? "", PUSH_BODY_MAX),
  };
}

function formatInviteText(workspaceName: string, item: NotificationItem): { title: string; body: string } {
  const name = item.invite?.name ?? "Someone";
  const did = item.type === "invite_accepted" ? "accepted" : "declined";
  return {
    title: clip(`${workspaceName}: Invitation ${did}`, PUSH_TITLE_MAX),
    body: clip(`${name} ${did} your invitation`, PUSH_BODY_MAX),
  };
}

function formatPushTitleAndBody(
  workspaceName: string,
  item: NotificationItem,
): { title: string; body: string } {
  if (item.type === "invite_accepted" || item.type === "invite_declined") return formatInviteText(workspaceName, item);
  if (item.type === "mention") return formatMentionText(workspaceName, item);
  if (item.type === "comment") return formatCommentText(workspaceName, item);
  if (item.type === "person_assigned") return formatAssignedText(workspaceName, item);
  if (item.team) return formatTeamText(workspaceName, item);
  return formatStatusText(workspaceName, item);
}

/**
 * Resolves a notification row for delivery, returning `null` when the recipient lost access,
 * the page is missing/trashed, the source comment was deleted, or the deep link fails validation.
 */
export async function renderNotificationDelivery(
  db: Pick<Db, "orm">,
  deps: DeliveryRenderDeps,
  n: NotificationRow,
): Promise<RenderedNotificationDelivery | null> {
  const parsedPayload = NotificationPayload.safeParse(n.payload);
  if (!parsedPayload.success) return null;

  const url = `/n/${n.id}?u=${n.userId}`;
  if (!isValidDeepLink(url, deps.appUrl)) return null;

  const [wsRow, renderedMap] = await Promise.all([
    deps.getWorkspaceRow(db, n.workspaceId),
    renderNotifications(db, deps, {
      workspaceId: n.workspaceId,
      userId: n.userId,
      rows: [n],
      withInvites: true,
    }),
  ]);
  if (wsRow === null) return null;

  const item = renderedMap.get(n.id);
  if (item === undefined || item.type === "unknown") return null;

  const { title, body } = formatPushTitleAndBody(wsRow.name, item);
  return {
    title,
    body,
    url,
    excerpt: item.excerpt,
    workspaceName: wsRow.name,
    item,
    payload: parsedPayload.data,
  };
}

/**
 * Public delivery text renderer (11.1): returns push/email-ready text and validated deep link,
 * or `null` when unreadable, page missing, or comment deleted.
 */
export async function renderNotificationText(
  db: Pick<Db, "orm">,
  deps: DeliveryRenderDeps,
  n: NotificationRow,
): Promise<RenderedNotificationText | null> {
  const rendered = await renderNotificationDelivery(db, deps, n);
  if (rendered === null) return null;
  return {
    title: rendered.title,
    body: rendered.body,
    url: rendered.url,
    excerpt: rendered.excerpt,
    workspaceName: rendered.workspaceName,
  };
}

/** Builds an absolute deep link URL from a validated relative path and `APP_URL`. */
export function buildAbsoluteDeepLink(
  appUrl: string,
  opts: { notificationId: NotificationRow["id"]; userId: NotificationRow["userId"]; workspaceId?: WorkspaceId },
): string {
  const path = `/n/${opts.notificationId}?u=${opts.userId}`;
  if (!isValidDeepLink(path, appUrl)) {
    throw new Error("Invalid deep link path or APP_URL");
  }
  return new URL(path, appUrl).toString();
}
