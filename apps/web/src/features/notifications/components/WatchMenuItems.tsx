import { useEffect, type ReactElement } from "react";
import type { PageId, WatchState } from "@tn/core/contracts";
import { CheckMark, IconBell, IconBellOff, IconInbox, IconReset, Menu, MenuItem, MenuSeparator, Popover, useAnchor, useSheetMode } from "../../../common/ui/index.ts";
import { useAccountStore } from "../../account/index.ts";
import { notificationsStore, useNotificationsStore } from "../useStore.ts";

export interface WatchMenuItemsProps {
  pageId: PageId;
  onSelected?: () => void;
}

const OPTIONS: ReadonlyArray<{ value: WatchState; label: string; short: string; Icon: typeof IconBellOff }> = [
  { value: "watch", label: "Watch page", short: "Watching", Icon: IconInbox },
  { value: "mute", label: "Mute page", short: "Muted", Icon: IconBellOff },
  { value: "default", label: "Default notifications", short: "Default", Icon: IconReset },
];

/** A phone shows one row with the current choice; the choices are a sheet of their own. */
function NotificationsRow({ state, error, children }: { state: WatchState; error: string | null; children: ReactElement[] }): ReactElement {
  const choices = useAnchor();
  return (
    <>
      <button type="button" role="menuitem" className="menu-item" aria-haspopup="menu" aria-expanded={choices.isOpen} onClick={choices.toggle}>
        <IconBell size={16} /> <span>Notifications</span>
        <span className="menu-value">{OPTIONS.find((o) => o.value === state)?.short}</span>
      </button>
      {choices.isOpen && (
        <Popover anchor={choices.anchor} onClose={choices.close} title="Notifications">
          <Menu>{children}</Menu>
          <SaveError message={error} />
        </Popover>
      )}
    </>
  );
}

function SaveError({ message }: { message: string | null }): ReactElement | null {
  if (message === null) return null;
  return (
    <div role="alert" className="menu-error">
      {message}
    </div>
  );
}

/** Page menu items to Watch / Mute / Default notifications for a page. */
export function WatchMenuItems({ pageId, onSelected }: WatchMenuItemsProps): ReactElement {
  const current = useAccountStore((s) => s.current);
  const account = current?.index ?? null;
  const userId = current?.user.userId ?? null;
  const entry = useNotificationsStore((s) => s.watches[pageId]);
  const state = entry?.state ?? "default";
  const saving = entry?.saving ?? false;
  const error = entry?.error ?? null;
  const sheet = useSheetMode();

  useEffect(() => {
    if (account === null || userId === null) return;
    void notificationsStore.actions.loadWatch({ account, userId }, pageId);
  }, [account, userId, pageId]);

  const handleSelect = (next: WatchState): void => {
    if (account === null || userId === null || saving) return;
    void notificationsStore.actions.setWatch({ account, userId }, pageId, next).then((ok) => {
      if (ok) onSelected?.();
    });
  };

  const options = (radio: boolean): ReactElement[] =>
    OPTIONS.map((option) => (
      <MenuItem
        key={option.value}
        active={!radio && state === option.value}
        checked={radio ? state === option.value : undefined}
        disabled={saving || account === null}
        onSelect={() => handleSelect(option.value)}
      >
        <option.Icon size={16} />
        <span>{option.label}</span>
        {state === option.value && <CheckMark />}
      </MenuItem>
    ));

  return (
    <>
      <MenuSeparator />
      {sheet ? (
        <NotificationsRow state={state} error={error}>{options(true)}</NotificationsRow>
      ) : (
        <>
          {options(false)}
          <SaveError message={error} />
        </>
      )}
    </>
  );
}
