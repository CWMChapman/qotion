import type { ReactElement, ReactNode } from "react";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronUp,
  IconCopy,
  IconDoubleRight,
  IconExpandDiagonal,
  IconLink,
  IconMore,
  IconTrash,
  Menu,
  MenuItem,
  Popover,
  useAnchor,
} from "../../common/ui/index.ts";
import { PeekModeMenu, type PeekModeChoice } from "./components/PeekModeMenu.tsx";
import type { PeekMode } from "../../common/routing/index.ts";

export interface PeekAction {
  id: "expand" | "previous" | "next" | "duplicate" | "link" | "trash";
  disabled: boolean;
  run: () => void;
}

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** `label` names the desktop button, `tip` its tooltip, `text` the menu row. */
const ACTIONS: Record<PeekAction["id"], { label: string; tip: string; text: string; icon: (size: number) => ReactNode }> = {
  expand: { label: "Open in full page", tip: `Open in full page\n${MAC ? "⌘↵" : "Ctrl+↵"}`, text: "Open in full page", icon: (s) => <IconExpandDiagonal size={s} /> },
  previous: { label: "Previous row", tip: "Previous row", text: "Previous", icon: (s) => <IconChevronUp size={s} /> },
  next: { label: "Next row", tip: "Next row", text: "Next", icon: (s) => <IconChevronDown size={s} /> },
  duplicate: { label: "Duplicate row", tip: "Duplicate", text: "Duplicate", icon: (s) => <IconCopy size={s} /> },
  link: { label: "Copy link", tip: "Copy link", text: "Copy link", icon: (s) => <IconLink size={s} /> },
  trash: { label: "Move row to Trash", tip: "Move to Trash", text: "Move to Trash", icon: (s) => <IconTrash size={s} /> },
};

export interface PeekBarProps {
  mobile: boolean;
  /** The row's title, named by the phone bar. */
  title: string;
  actions: readonly PeekAction[];
  onClose: () => void;
  /** Desktop only: the form of the peek, the switcher's choice, and the favorite star. */
  desktop: { shown: "side" | "center"; mode: PeekMode; onMode: (choice: PeekModeChoice) => void; star: ReactNode };
}

function MoreMenu({ actions }: { actions: readonly PeekAction[] }): ReactElement {
  const menu = useAnchor();
  return (
    <>
      <button type="button" className="icon-btn peek-more" aria-label="Row actions" aria-haspopup="menu" onClick={menu.toggle}>
        <IconMore size={20} />
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close}>
          <Menu>
            {actions.map((action) => (
              <MenuItem
                key={action.id}
                danger={action.id === "trash"}
                disabled={action.disabled}
                onSelect={() => {
                  menu.close();
                  action.run();
                }}
              >
                {ACTIONS[action.id].icon(20)}
                {ACTIONS[action.id].text}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      )}
    </>
  );
}

function BarButton({ action, tipEnd = false }: { action: PeekAction; tipEnd?: boolean }): ReactElement {
  const { label, tip, icon } = ACTIONS[action.id];
  return (
    <button
      type="button"
      className={tipEnd ? "icon-btn peek-tip peek-tip--end" : "icon-btn peek-tip"}
      aria-label={label}
      data-tip={tip}
      disabled={action.disabled}
      onClick={action.run}
    >
      {icon(18)}
    </button>
  );
}

/**
 * The peek's toolbar. Desktop, in Notion's order: close, full page, mode and row arrows on the left; link,
 * favorite and "…" on the right. A phone has back, title and "…".
 */
export function PeekBar({ mobile, title, actions, onClose, desktop }: PeekBarProps): ReactElement {
  if (mobile) {
    return (
      <div className="peek-bar peek-bar--mobile">
        <button type="button" className="icon-btn peek-back" aria-label="Back" onClick={onClose}>
          <IconChevronLeft size={24} />
        </button>
        <span className="peek-bar__title" aria-hidden="true">{title === "" ? "Untitled" : title}</span>
        <MoreMenu actions={actions} />
      </div>
    );
  }
  const byId = (...ids: PeekAction["id"][]): PeekAction[] => actions.filter((action) => ids.includes(action.id));
  const unavailable = byId("expand")[0]?.disabled ?? true;
  return (
    <div className="peek-bar">
      <button type="button" className="icon-btn peek-tip peek-close" aria-label="Close peek" data-tip={"Close\nEsc"} onClick={onClose}>
        <IconDoubleRight size={18} />
      </button>
      {byId("expand").map((action) => (
        <BarButton key={action.id} action={action} />
      ))}
      <span className="peek-bar__sep" aria-hidden="true" />
      <PeekModeMenu shown={desktop.shown} mode={desktop.mode} disabled={unavailable} onChoose={desktop.onMode} />
      {byId("previous", "next").map((action) => (
        <BarButton key={action.id} action={action} />
      ))}
      <span className="peek-bar__spacer" />
      {byId("link").map((action) => (
        <BarButton key={action.id} action={action} tipEnd />
      ))}
      {desktop.star}
      <MoreMenu actions={byId("duplicate", "trash")} />
    </div>
  );
}
