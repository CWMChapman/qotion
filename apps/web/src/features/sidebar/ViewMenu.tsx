import type { ReactElement } from "react";
import type { PageId, ViewId } from "@tn/core/contracts";
import { IconArrowUpRight, IconCompose, IconCopy, IconLink, IconTrash, Menu, MenuItem, MenuSeparator, Popover } from "../../common/ui/index.ts";
import { copyLink } from "./copyLink.ts";
import { deleteView, duplicateView } from "./viewActions.ts";

export interface ViewMenuProps {
  anchor: HTMLElement | null;
  pageId: PageId;
  viewId: ViewId;
  href: string;
  canDelete: boolean;
  onClose: () => void;
  onRename: () => void;
  onOpen: (path: string) => void;
}

export function ViewMenu(props: ViewMenuProps): ReactElement | null {
  const { anchor, pageId, viewId, href, canDelete, onClose } = props;
  if (anchor === null) return null;
  const select = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={200} align="start">
      <Menu>
        <MenuItem onSelect={select(() => props.onOpen(href))}>
          <IconArrowUpRight size={15} />
          <span>Open</span>
        </MenuItem>
        <MenuItem onSelect={select(() => void copyLink(href))}>
          <IconLink size={15} />
          <span>Copy link</span>
        </MenuItem>
        <MenuItem onSelect={select(props.onRename)}>
          <IconCompose size={15} />
          <span>Rename</span>
        </MenuItem>
        <MenuItem onSelect={select(() => void duplicateView(pageId, viewId))}>
          <IconCopy size={15} />
          <span>Duplicate</span>
        </MenuItem>
        {canDelete && (
          <>
            <MenuSeparator />
            <MenuItem
              danger
              onSelect={select(() => {
                if (window.location.search.includes(viewId)) props.onOpen(window.location.pathname);
                void deleteView(pageId, viewId);
              })}
            >
              <IconTrash size={15} />
              <span>Delete</span>
            </MenuItem>
          </>
        )}
      </Menu>
    </Popover>
  );
}
