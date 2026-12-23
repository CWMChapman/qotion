import type { ReactElement } from "react";
import { IconInbox } from "../../../common/ui/index.ts";
import { useAccountStore } from "../../account/index.ts";
import { useInvitesStore, useInvitesSync } from "../../invite/index.ts";
import { useNotificationsStore, useNotificationsSync } from "../useStore.ts";
import "./InboxButton.css";

export interface InboxButtonProps {
  active?: boolean;
  onClick: () => void;
}

/** Sidebar item "Inbox" with live unread badge (notifications plus pending invitations). */
export function InboxButton({ active = false, onClick }: InboxButtonProps): ReactElement {
  useNotificationsSync();
  useInvitesSync();
  const workspaceId = useAccountStore((s) => s.workspace?.workspace.id ?? null);
  const unreadCount = useNotificationsStore((s) => (s.workspaceId === workspaceId ? s.unreadCount : 0));
  const inviteCount = useInvitesStore((s) => s.items.length);
  const total = unreadCount + inviteCount;
  const badge = total > 99 ? "99+" : String(total);

  return (
    <button
      type="button"
      className={active ? "sb-item active inbox-btn" : "sb-item inbox-btn"}
      aria-label={total > 0 ? `Inbox, ${total} unread` : "Inbox"}
      onClick={onClick}
    >
      <IconInbox size={18} />
      <span className="sb-text">Inbox</span>
      {total > 0 && <span className="inbox-btn__badge">{badge}</span>}
    </button>
  );
}
