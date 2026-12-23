import { useState } from "react";
import type { View, ViewId } from "@tn/core/contracts";
import {
  type AnchorPoint,
  IconCompose,
  IconCopy,
  IconLink,
  IconSettings,
  IconTrash,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
} from "../../../../common/ui/index.ts";
import { databaseActions } from "../../store.ts";
import { DeleteViewDialog } from "./DeleteViewDialog.tsx";
import { copyViewLink } from "./viewLink.ts";

export interface ViewTabMenuProps {
  view: View;
  canDelete: boolean;
  fallbackViewId: ViewId | undefined;
  anchor: HTMLElement | null;
  point: AnchorPoint | null;
  onStartRename: () => void;
  onEdit: () => void;
  onSelectView: (id: ViewId) => void;
  onClose: () => void;
  /** Hands the delete confirmation to the caller, which has to close its own surface first. */
  onRequestDelete?: () => void;
}

/** Context / "…" menu for a database view tab: Rename (inline), Edit view, Copy link, Duplicate view, Delete view (confirm, not last). */
export function ViewTabMenu({
  view,
  canDelete,
  fallbackViewId,
  anchor,
  point,
  onStartRename,
  onEdit,
  onSelectView,
  onClose,
  onRequestDelete,
}: ViewTabMenuProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  const duplicate = () => {
    onClose();
    void databaseActions.duplicateView(view.config.id).then((newId) => {
      if (newId !== null) onSelectView(newId);
    });
  };

  return (
    <>
      {!confirmOpen && (
        <Popover anchor={anchor} point={point} onClose={onClose} width={200}>
          <Menu>
            <MenuItem
              onSelect={() => {
                onClose();
                onStartRename();
              }}
            >
              <IconCompose size={15} /> Rename
            </MenuItem>
            <MenuItem
              onSelect={() => {
                onClose();
                onEdit();
              }}
            >
              <IconSettings size={15} /> Edit view
            </MenuItem>
            <MenuItem
              onSelect={() => {
                onClose();
                copyViewLink(view);
              }}
            >
              <IconLink size={15} /> Copy link to view
            </MenuItem>
            <MenuItem onSelect={duplicate}>
              <IconCopy size={15} /> Duplicate view
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              danger
              disabled={!canDelete}
              onSelect={() => {
                if (!canDelete) return;
                if (onRequestDelete === undefined) setConfirmOpen(true);
                else onRequestDelete();
              }}
            >
              <IconTrash size={15} /> Delete view
            </MenuItem>
          </Menu>
        </Popover>
      )}
      {confirmOpen && (
        <DeleteViewDialog view={view} fallbackViewId={fallbackViewId} onSelectView={onSelectView} onClose={onClose} onDone={() => setConfirmOpen(false)} />
      )}
    </>
  );
}
