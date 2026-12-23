import type { ReactElement } from "react";
import type { NotificationItem } from "@tn/core/contracts";
import { IconChevronLeft, IconMore, Menu, MenuItem, Popover, useAnchor } from "../../../common/ui/index.ts";
import { Sheet } from "../../../common/ui/Sheet.tsx";
import { MyInvites } from "../../invite/index.ts";
import { notificationsStore, useNotificationsStore } from "../useStore.ts";
import { InboxList } from "./InboxList.tsx";

export interface InboxSheetProps {
  visible: readonly NotificationItem[];
  onSelect: (item: NotificationItem) => void;
  onClose: () => void;
  /** Called after an invitation is accepted (the workspace is already open). */
  onAccepted?: () => void;
}

const TABS = [
  { label: "All", unreadOnly: false, archived: false },
  { label: "Unread", unreadOnly: true, archived: false },
  { label: "Archived", unreadOnly: false, archived: true },
] as const;

/** The Inbox on a phone: a full-screen sheet with All/Unread/Archived tabs and its actions behind "…". */
export function InboxSheet({ visible, onSelect, onClose, onAccepted }: InboxSheetProps): ReactElement {
  const unreadOnly = useNotificationsStore((s) => s.unreadOnly);
  const unreadCount = useNotificationsStore((s) => s.unreadCount);
  const archived = useNotificationsStore((s) => s.archived);
  const menu = useAnchor();
  const archive = (target: { read: true } | { all: true }): void => {
    void notificationsStore.actions.archive(target);
    menu.close();
  };

  return (
    <Sheet
      open
      variant="full"
      title="Inbox"
      onClose={onClose}
      start={
        <button type="button" className="sheet__button" aria-label="Close inbox" onClick={onClose}>
          <IconChevronLeft size={20} />
        </button>
      }
      end={
        <button type="button" className="sheet__button" aria-label="Inbox actions" onClick={menu.open}>
          <IconMore />
        </button>
      }
    >
      <div className="inbox-sheet">
        {!archived && <MyInvites onAccepted={onAccepted} />}
        <div className="inbox-sheet__tabs" role="group" aria-label="Filter notifications">
          {TABS.map((tab) => (
            <button
              key={tab.label}
              type="button"
              className="inbox-sheet__tab"
              aria-pressed={unreadOnly === tab.unreadOnly && archived === tab.archived}
              onClick={() =>
                void (tab.archived
                  ? notificationsStore.actions.setArchived(true)
                  : notificationsStore.actions.setUnreadOnly(tab.unreadOnly))
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
        <InboxList visible={visible} onSelect={onSelect} />
      </div>
      {menu.anchor !== null && (
        <Popover anchor={menu.anchor} onClose={menu.close}>
          <Menu>
            <MenuItem
              disabled={unreadCount === 0}
              onSelect={() => {
                void notificationsStore.actions.markAllRead();
                menu.close();
              }}
            >
              Mark all read
            </MenuItem>
            <MenuItem disabled={archived || visible.length === 0} onSelect={() => archive({ read: true })}>
              Archive read
            </MenuItem>
            <MenuItem disabled={archived || visible.length === 0} onSelect={() => archive({ all: true })}>
              Archive all
            </MenuItem>
          </Menu>
        </Popover>
      )}
    </Sheet>
  );
}
