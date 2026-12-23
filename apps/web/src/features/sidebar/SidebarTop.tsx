import { useState, type DragEvent, type ReactElement } from "react";
import { PageId } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { activeWorkspace, Link, useLocation, workspacePath } from "../../common/routing/index.ts";
import { IconHome, IconSearch, IconSettings, IconTemplates, IconTrash } from "../../common/ui/index.ts";
import { InboxButton, InboxPanel } from "../notifications/index.ts";
import { openTemplates } from "../templates/index.ts";
import { useDragOptional } from "./dragContext.tsx";
import { sidebarActions } from "./store.ts";

export interface SidebarTopProps {
  /** `top` renders Home/Inbox/Search above the tree; `bottom` renders Templates/Trash/Settings below it. */
  placement: "top" | "bottom";
  onSearch: () => void;
  onNavigate: () => void;
}

/** Where the Settings item goes: phones land on the section list, the desktop modal on Appearance. */
function useSettingsLink(workspace: ReturnType<typeof activeWorkspace>) {
  const isMobile = useIsMobile();
  const path = (page: string): string => (workspace === null ? `/${page}` : workspacePath(workspace, page));
  const root = path("settings");
  return {
    to: isMobile ? root : path("settings/appearance"),
    active: (pathname: string): boolean => pathname === root || pathname.startsWith(`${root}/`),
  };
}

/** Home / Inbox / Search / Settings / Trash items. Members and notifications change these in one place; the shell stays put. */
export function SidebarTop({ placement, onSearch, onNavigate }: SidebarTopProps): ReactElement {
  const { pathname } = useLocation();
  const [inboxOpen, setInboxOpen] = useState(false);
  const [trashDragOver, setTrashDragOver] = useState(false);
  const drag = useDragOptional();
  const workspace = activeWorkspace(pathname);
  const home = workspace === null ? "/" : workspacePath(workspace);
  const settings = useSettingsLink(workspace);
  const trash = workspace === null ? "/trash" : workspacePath(workspace, "trash");

  const onTrashDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setTrashDragOver(false);
    const raw = drag?.draggingId ?? event.dataTransfer?.getData("text/plain");
    drag?.setDragging(null);
    const parsed = PageId.safeParse(raw);
    if (parsed.success) void sidebarActions.trash(parsed.data);
  };

  if (placement === "top") {
    return (
      <>
        <div className="sb-section">
          <Link className={pathname === home && !inboxOpen ? "sb-item active" : "sb-item"} to={home} onClick={onNavigate}>
            <IconHome size={18} />
            <span className="sb-text">Home</span>
          </Link>
          <InboxButton active={inboxOpen} onClick={() => setInboxOpen((open) => !open)} />
          <button type="button" className="sb-item" onClick={onSearch}>
            <IconSearch size={18} />
            <span className="sb-text">Search</span>
            <kbd className="sb-kbd">⌘K</kbd>
          </button>
        </div>
        {inboxOpen && <InboxPanel onClose={() => setInboxOpen(false)} onNavigate={onNavigate} />}
      </>
    );
  }

  const trashClass = [
    "sb-item",
    pathname === trash ? "active" : "",
    trashDragOver ? "sb-trash-drop" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="sb-section sb-bottom">
      <button
        type="button"
        className="sb-item"
        onClick={() => {
          onNavigate();
          openTemplates();
        }}
      >
        <IconTemplates size={18} />
        <span className="sb-text">Templates</span>
      </button>
      {/* Drag targets live on the wrapper: Link only forwards click props. */}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setTrashDragOver(true);
        }}
        onDragLeave={() => setTrashDragOver(false)}
        onDrop={onTrashDrop}
      >
        <Link className={trashClass} to={trash} onClick={onNavigate}>
          <IconTrash size={18} />
          <span className="sb-text">Trash</span>
        </Link>
      </div>
      <Link className={settings.active(pathname) ? "sb-item active" : "sb-item"} to={settings.to} onClick={onNavigate}>
        <IconSettings size={18} />
        <span className="sb-text">Settings</span>
      </Link>
    </div>
  );
}
