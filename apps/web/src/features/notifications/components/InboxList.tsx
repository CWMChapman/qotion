import type { ReactElement } from "react";
import type { NotificationItem } from "@tn/core/contracts";
import { relativeTime } from "../../../common/time/relativeTime.ts";
import { IconClose, IconInbox } from "../../../common/ui/index.ts";
import { notificationsStore, useNotificationsStore } from "../useStore.ts";

type TeamNoticeType = "team_join_request" | "team_join_approved" | "team_added" | "role_changed";

function describeTeamItem(type: TeamNoticeType, item: NotificationItem): string {
  const who = item.actor?.name ?? "Someone";
  const team = item.team?.name ?? "a teamspace";
  switch (type) {
    case "team_join_request":
      return `${who} asked to join ${team}`;
    case "team_join_approved":
      return `${who} approved your request to join ${team}`;
    case "team_added":
      return `${who} added you to ${team}`;
    case "role_changed":
      return `${who} made you ${item.team?.role === "owner" ? "an owner" : "a member"} of ${team}`;
  }
}

function describeStatus(item: NotificationItem): string {
  if (item.statusChange === null) return "Status changed";
  const who = item.actor?.name ?? "Someone";
  return `${who} changed ${item.statusChange.propertyName} to ${item.statusChange.to ?? "empty"}`;
}

function describeAssigned(item: NotificationItem): string {
  const lead = item.actor ? `${item.actor.name} assigned you to` : "You were assigned to";
  return `${lead} ${item.page?.title || "Untitled"}${item.assignment ? ` · ${item.assignment.propertyName}` : ""}`;
}

function describeInvite(item: NotificationItem): string {
  const name = item.invite?.name ?? "Someone";
  return `${name} ${item.type === "invite_accepted" ? "accepted" : "declined"} your invitation`;
}

type Describer = (item: NotificationItem) => string;

const DESCRIBERS: Record<NotificationItem["type"], Describer> = {
  mention: (item) => (item.actor ? `${item.actor.name} mentioned you` : "You were mentioned"),
  comment: (item) => (item.actor ? `${item.actor.name} commented` : "New comment"),
  status_change: describeStatus,
  person_assigned: describeAssigned,
  team_join_request: (item) => describeTeamItem("team_join_request", item),
  team_join_approved: (item) => describeTeamItem("team_join_approved", item),
  team_added: (item) => describeTeamItem("team_added", item),
  role_changed: (item) => describeTeamItem("role_changed", item),
  invite_accepted: describeInvite,
  invite_declined: describeInvite,
  unknown: () => "Unsupported notification",
};

function describeItem(item: NotificationItem): string {
  return DESCRIBERS[item.type](item);
}

/** The second line: the page, the team of a team notice, or the invitee's email of an invite notice. */
function describePlace(item: NotificationItem): string {
  if (item.page !== null) return item.page.title || "Untitled";
  if (item.invite !== undefined && item.invite !== null) return item.invite.email;
  return item.team?.name ?? "";
}

export interface InboxListProps {
  /** The items of the current filter. */
  visible: readonly NotificationItem[];
  onSelect: (item: NotificationItem) => void;
  /** Called before a row is archived: its button goes away with it. */
  onArchive?: () => void;
}

interface InboxRowProps {
  item: NotificationItem;
  archived: boolean;
  onSelect: (item: NotificationItem) => void;
  onArchive: (() => void) | undefined;
}

// The list item holds both buttons: a list may own nothing but its items.
function InboxRow({ item, archived, onSelect, onArchive }: InboxRowProps): ReactElement {
  const unread = item.readAt === null;
  const archive = (): void => {
    onArchive?.();
    void notificationsStore.actions.archive({ ids: [item.id] });
  };
  return (
    <div className="inbox-panel__row" role="listitem">
      <button
        type="button"
        className={`inbox-panel__item${unread ? " inbox-panel__item--unread" : ""}`}
        onClick={() => onSelect(item)}
      >
        <span className={`inbox-panel__dot${unread ? "" : " inbox-panel__dot--read"}`} aria-hidden="true" />
        <span className="inbox-panel__item-body">
          <span className="inbox-panel__item-summary">{describeItem(item)}</span>
          <span className="inbox-panel__item-page">{describePlace(item)}</span>
          {item.excerpt !== null && <span className="inbox-panel__item-excerpt">{item.excerpt}</span>}
          <span className="inbox-panel__item-time">{relativeTime(item.createdAt)}</span>
        </span>
      </button>
      {!archived && (
        <button type="button" className="inbox-panel__archive" aria-label="Archive notification" title="Archive" onClick={archive}>
          <IconClose size={14} />
        </button>
      )}
    </div>
  );
}

/** The notification rows with their error, loading, empty and paging states. */
export function InboxList({ visible, onSelect, onArchive }: InboxListProps): ReactElement {
  const unreadOnly = useNotificationsStore((s) => s.unreadOnly);
  const archived = useNotificationsStore((s) => s.archived);
  const loading = useNotificationsStore((s) => s.loading);
  const loadingMore = useNotificationsStore((s) => s.loadingMore);
  const nextCursor = useNotificationsStore((s) => s.nextCursor);
  const error = useNotificationsStore((s) => s.error);

  return (
    <>
      {error !== null && (
        <div className="inbox-panel__error" role="alert">
          {error}
        </div>
      )}

      <div className="inbox-panel__list">
        {loading && visible.length === 0 && <div className="inbox-panel__empty">Loading notifications…</div>}
        {!loading && visible.length === 0 && (
          <div className="inbox-panel__blank">
            <IconInbox size={32} />
            <div className="inbox-panel__empty">
              {archived ? "No archived notifications" : unreadOnly ? "No unread notifications" : "You're all caught up"}
            </div>
            {!archived && <p>New mentions and replies show up here.</p>}
          </div>
        )}
        {visible.length > 0 && (
          <div className="inbox-panel__rows" role="list">
            {visible.map((item) => (
              <InboxRow key={item.id} item={item} archived={archived} onSelect={onSelect} onArchive={onArchive} />
            ))}
          </div>
        )}
        {nextCursor !== null && (
          <button
            type="button"
            className="inbox-panel__more"
            disabled={loadingMore}
            onClick={() => void notificationsStore.actions.loadMore()}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        )}
      </div>
    </>
  );
}
