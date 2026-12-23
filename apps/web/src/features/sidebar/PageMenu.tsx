import { useState } from "react";
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { navigate, pagePath } from "../../common/routing/index.ts";
import {
  IconArrowRight,
  IconArrowUpRight,
  IconCompose,
  IconCopy,
  IconLink,
  IconStar,
  IconTrash,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  toastStore,
} from "../../common/ui/index.ts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { copyLink } from "./copyLink.ts";
import { neighbourFocus } from "./focusNeighbour.ts";
import { MoveToPicker } from "./MoveToPicker.tsx";
import { PageMenuTouchItems } from "./PageMenuTouchItems.tsx";
import "./PageMenu.css";
import { sidebarActions, sidebarSelectors, sidebarStore } from "./store.ts";
import { useMenuShortcuts } from "./useMenuShortcuts.ts";
import { useSidebar } from "./useStore.ts";

export interface PageMenuProps {
  pageId: PageId;
  href: string;
  workspace: { n: string; slug: string } | null;
  anchor: HTMLElement | null;
  onClose: () => void;
  onRename: () => void;
  /** Opened from a Favorites row. */
  favorite?: boolean;
}

function Hint({ keys }: { keys: string }): ReactElement {
  return (
    <kbd className="sb-menu-hint" aria-hidden>
      {keys}
    </kbd>
  );
}

/** Context / `…` action menu shared by tree rows and favorite rows. */
export function PageMenu({ pageId, href, workspace, anchor, onClose, onRename, favorite = false }: PageMenuProps): ReactElement | null {
  const [moving, setMoving] = useState(false);
  const mobile = useIsMobile();
  const isFav = useSidebar((s) => sidebarSelectors.isFavorite(s, pageId));
  const handleClose = () => {
    setMoving(false);
    onClose();
  };
  const duplicate = (): void => {
    const from = window.location.pathname;
    const title = sidebarStore.getState().pages[pageId]?.title ?? "";
    void sidebarActions.duplicate(pageId).then((copiedId) => {
      if (copiedId === null || workspace === null) return;
      const open = (): void => navigate(pagePath(workspace, copiedId));
      // A slow copy must not pull the user off the page they have since moved to.
      if (window.location.pathname === from) return open();
      const message = `Duplicated “${title === "" ? "Untitled" : title}”`;
      toastStore.show({ message, action: { label: "Open", onAction: open } });
    });
    handleClose();
  };
  const rename = (): void => {
    handleClose();
    onRename();
  };
  const openTab = (): void => {
    window.open(href, "_blank", "noopener,noreferrer");
    handleClose();
  };
  useMenuShortcuts(anchor !== null, { d: duplicate, r: rename, p: () => setMoving(true), enter: openTab });
  if (anchor === null) return null;

  return (
    <Popover anchor={anchor} onClose={handleClose} width={240} align="start">
      {moving ? (
        <MoveToPicker pageId={pageId} onBack={() => setMoving(false)} onClose={handleClose} />
      ) : (
        <Menu>
          {mobile && <PageMenuTouchItems pageId={pageId} workspace={workspace} favorite={favorite} onClose={handleClose} />}
          <MenuItem
            onSelect={() => {
              void (isFav ? sidebarActions.removeFavorite(pageId) : sidebarActions.addFavorite(pageId));
              handleClose();
            }}
          >
            <IconStar size={15} />
            <span>{isFav ? "Remove from Favorites" : "Add to Favorites"}</span>
          </MenuItem>
          <MenuItem onSelect={duplicate}>
            <IconCopy size={15} />
            <span>Duplicate</span>
            <Hint keys="⌘D" />
          </MenuItem>
          <MenuItem onSelect={rename}>
            <IconCompose size={15} />
            <span>Rename</span>
            <Hint keys="⌘⇧R" />
          </MenuItem>
          <MenuItem
            onSelect={() => {
              void copyLink(href);
              handleClose();
            }}
          >
            <IconLink size={15} />
            <span>Copy link</span>
          </MenuItem>
          <MenuItem onSelect={() => setMoving(true)}>
            <IconArrowRight size={15} />
            <span>Move to…</span>
            <Hint keys="⌘⇧P" />
          </MenuItem>
          <MenuItem onSelect={openTab}>
            <IconArrowUpRight size={15} />
            <span>Open in new tab</span>
            <Hint keys="⌘⇧↵" />
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            danger
            onSelect={() => {
              const refocus = neighbourFocus(anchor);
              void sidebarActions.trash(pageId);
              handleClose();
              refocus();
            }}
          >
            <IconTrash size={15} />
            <span>Move to Trash</span>
          </MenuItem>
        </Menu>
      )}
    </Popover>
  );
}
