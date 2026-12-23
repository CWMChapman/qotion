import { useEffect, useRef, type ReactElement } from "react";
import type { NotificationItem } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { navigate } from "../../../common/routing/index.ts";
import { IconClose } from "../../../common/ui/index.ts";
import { useAccountStore } from "../../account/index.ts";
import { MyInvites } from "../../invite/index.ts";
import { notificationsStore, useNotificationsStore } from "../useStore.ts";
import { InboxList } from "./InboxList.tsx";
import "./InboxPanel.css";
import { InboxSheet, type InboxSheetProps } from "./InboxSheet.tsx";
import { useInboxDismiss } from "./useInboxDismiss.ts";
import { movePanelFocus, useInitialFocus } from "./useInboxKeyboard.ts";

export interface InboxPanelProps {
  onClose: () => void;
  onNavigate?: () => void;
}

export function buildNotificationTarget(accountIndex: number, item: NotificationItem): string {
  const workspace = `/u/${accountIndex}/w/${encodeURIComponent(item.workspaceSlug)}`;
  // Invite notices are about the workspace's invitations, shown in Settings → Members.
  if (item.invite !== undefined && item.invite !== null) return `${workspace}/settings/members`;
  if (item.page === null) {
    // Join requests and access changes live in Settings → Teamspaces.
    const team = item.team ?? null;
    return team === null ? workspace : `${workspace}/settings/teams?team=${encodeURIComponent(team.id)}`;
  }
  const comment = item.commentId !== null ? `&comment=${encodeURIComponent(item.commentId)}` : "";
  const query = item.threadId !== null ? `?thread=${encodeURIComponent(item.threadId)}${comment}` : "";
  const hash = item.blockId !== null ? `#block-${encodeURIComponent(item.blockId)}` : "";
  return `${workspace}/p/${item.page.id}${query}${hash}`;
}

/** The Inbox: a drawer beside the sidebar, or a full-screen sheet on a phone. */
export function InboxPanel({ onClose, onNavigate }: InboxPanelProps): ReactElement {
  const mobile = useIsMobile();
  const accountIndex = useAccountStore((s) => s.current?.index ?? 0);
  const items = useNotificationsStore((s) => s.items);
  const unreadOnly = useNotificationsStore((s) => s.unreadOnly);
  // Filtered at render so an optimistic "read" leaves the Unread view at once.
  const visible = unreadOnly ? items.filter((item) => item.readAt === null) : items;

  // The Inbox opens on the inbox, not the archive it was left on, and fetches
  // anything missed since the last load (a dropped socket).
  useEffect(() => {
    const { actions, getState } = notificationsStore;
    void (getState().archived ? actions.setArchived(false) : actions.reload());
  }, []);

  const handleSelect = (item: NotificationItem): void => {
    if (item.readAt === null) {
      void notificationsStore.actions.markRead(item.id);
    }
    navigate(buildNotificationTarget(accountIndex, item));
    onNavigate?.();
    onClose();
  };

  return mobile ? (
    <InboxSheet
      visible={visible}
      onSelect={handleSelect}
      onClose={onClose}
      onAccepted={() => {
        onNavigate?.();
        onClose();
      }}
    />
  ) : (
    <InboxDrawer
      visible={visible}
      onSelect={handleSelect}
      onClose={onClose}
      onAccepted={() => {
        onNavigate?.();
        onClose();
      }}
    />
  );
}

/** Notion-style Inbox drawer with unread filter, mark all read, and deep navigation. */
function InboxDrawer({ visible, onSelect, onClose, onAccepted }: InboxSheetProps): ReactElement {
  const unreadCount = useNotificationsStore((s) => s.unreadCount);
  const unreadOnly = useNotificationsStore((s) => s.unreadOnly);
  const loading = useNotificationsStore((s) => s.loading);
  const archived = useNotificationsStore((s) => s.archived);

  const panelRef = useRef<HTMLElement>(null);
  const closeAndRefocus = useInboxDismiss(panelRef, onClose);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useInitialFocus(panelRef, visible.length, loading);

  const handleMarkAll = (): void => {
    // The button disables itself, which would drop focus to the body.
    headingRef.current?.focus();
    void notificationsStore.actions.markAllRead();
  };

  const handleArchive = (): void => headingRef.current?.focus();

  return (
    <aside ref={panelRef} className="inbox-panel" aria-label="Inbox" onKeyDown={movePanelFocus}>
      <div className="inbox-panel__header">
        <h2 ref={headingRef} className="inbox-panel__title" tabIndex={-1}>
          Inbox
        </h2>
        <div className="inbox-panel__actions">
          <button
            type="button"
            className={`inbox-panel__filter${unreadOnly ? " inbox-panel__filter--active" : ""}`}
            aria-pressed={unreadOnly}
            onClick={() => void notificationsStore.actions.setUnreadOnly(!unreadOnly)}
          >
            Unread
          </button>
          <button
            type="button"
            className={`inbox-panel__filter${archived ? " inbox-panel__filter--active" : ""}`}
            aria-pressed={archived}
            onClick={() => void notificationsStore.actions.setArchived(!archived)}
          >
            Archived
          </button>
          <button
            type="button"
            className="inbox-panel__mark-all"
            disabled={unreadCount === 0}
            onClick={handleMarkAll}
          >
            Mark all read
          </button>
          <button type="button" className="icon-btn" aria-label="Close inbox" onClick={closeAndRefocus}>
            <IconClose size={16} />
          </button>
        </div>
      </div>

      {!archived && <MyInvites onAccepted={onAccepted} />}
      {!archived && visible.length > 0 && <ArchiveBar onArchive={handleArchive} />}
      <InboxList visible={visible} onSelect={onSelect} onArchive={handleArchive} />
    </aside>
  );
}

function ArchiveBar({ onArchive }: { onArchive: () => void }): ReactElement {
  const run = (target: { read: true } | { all: true }): void => {
    onArchive();
    void notificationsStore.actions.archive(target);
  };
  return (
    <div className="inbox-panel__bulk">
      <button type="button" className="inbox-panel__mark-all" onClick={() => run({ read: true })}>
        Archive read
      </button>
      <button type="button" className="inbox-panel__mark-all" onClick={() => run({ all: true })}>
        Archive all
      </button>
    </div>
  );
}
