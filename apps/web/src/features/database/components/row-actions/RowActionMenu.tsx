import { useEffect, useState, useSyncExternalStore, type ReactElement, type SyntheticEvent } from "react";
import type { CollectionId, RowId } from "@tn/core/contracts";
import { copyLinkWithToast } from "../../../../common/clipboard/copyText.ts";
import { navigate, pagePath } from "../../../../common/routing/index.ts";
import {
  type AnchorPoint,
  IconArrowUpRight,
  IconComment,
  IconPage,
  IconStar,
  IconCopy,
  IconExpand,
  IconLink,
  IconTrash,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
} from "../../../../common/ui/index.ts";
import { useAccountStore } from "../../../account/index.ts";
import { type RowMenuPorts, rowMenuPorts } from "../../rowMenuPorts.ts";
import { trashRowWithUndo } from "../../rowTrash.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import "./RowActionMenu.css";

export { trashRowWithUndo };

export interface RowActionMenuProps {
  collectionId: CollectionId;
  rowId: RowId;
  anchor: HTMLElement | null;
  point: AnchorPoint | null;
  onOpenPeek: (rowId: RowId) => void;
  onClose: () => void;
}

const Hint = ({ keys }: { keys: string }): ReactElement => (
  <span className="row-menu__hint" aria-hidden>
    {keys}
  </span>
);

/** The hinted keys work while the menu is open. */
function useMenuKeys(actions: { copy: () => void; duplicate: () => void; trash: () => void }): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const action =
        mod && key === "l" ? actions.copy : mod && key === "d" ? actions.duplicate : !mod && (key === "delete" || key === "backspace") ? actions.trash : null;
      if (action === null) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  });
}

const noSubscribe = () => () => undefined;

function RowIconPicker({ ports, rowId, anchor, point, onClose }: Pick<RowActionMenuProps, "rowId" | "anchor" | "point" | "onClose"> & { ports: RowMenuPorts }): ReactElement {
  const icon = databaseStore.getState().rows[rowId]?.icon ?? null;
  return <ports.IconPicker anchor={anchor} point={point} currentIcon={icon} onSelect={(next) => void databaseActions.setRowIcon(rowId, next)} onClose={onClose} />;
}

/** Shared row/card context & handle menu: Open, peek, new tab, Favorites, icon, comment, Copy link, Duplicate, Move to Trash (+ Undo). */
export function RowActionMenu({
  collectionId,
  rowId,
  anchor,
  point,
  onOpenPeek,
  onClose,
}: RowActionMenuProps): ReactElement {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const fullPath =
    current !== null && workspace !== null
      ? pagePath({ n: String(current.index), slug: workspace.workspace.slug }, rowId)
      : `/p/${rowId}`;

  // Menu clicks bubble through the React tree into the card/row, whose onClick opens the row: stop them here.
  const stop = (event: SyntheticEvent): void => event.stopPropagation();
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const copy = run(() => void copyLinkWithToast(`${origin}${fullPath}`));
  const duplicate = run(() => void databaseActions.duplicateRow(rowId));
  const trash = run(() => trashRowWithUndo(rowId, collectionId));
  const ports = rowMenuPorts();
  const favorite = useSyncExternalStore(ports?.favorites.subscribe ?? noSubscribe, () => ports?.favorites.has(rowId) ?? false);
  const [picking, setPicking] = useState(false);
  useMenuKeys({ copy, duplicate, trash });
  if (picking && ports !== null) {
    return (
      <span onClick={stop} onContextMenu={stop}>
        <RowIconPicker ports={ports} rowId={rowId} anchor={anchor} point={point} onClose={onClose} />
      </span>
    );
  }
  return (
    <span onClick={stop} onContextMenu={stop}>
    <Popover anchor={anchor} point={point} onClose={onClose} width={210}>
      <Menu>
        <MenuItem onSelect={run(() => navigate(fullPath))}>
          <IconExpand size={15} /> Open
        </MenuItem>
        <MenuItem onSelect={run(() => onOpenPeek(rowId))}>
          <IconArrowUpRight size={15} /> Open in peek
        </MenuItem>
        <MenuItem onSelect={run(() => void window.open(fullPath, "_blank", "noopener,noreferrer"))}>
          <IconArrowUpRight size={15} /> Open in new tab
        </MenuItem>
        <MenuSeparator />
        {ports !== null && (
          <>
            <MenuItem onSelect={run(() => ports.favorites.toggle(rowId))}>
              <IconStar size={15} /> {favorite ? "Remove from Favorites" : "Add to Favorites"}
            </MenuItem>
            <MenuItem onSelect={() => setPicking(true)}>
              <IconPage size={15} /> Edit icon
            </MenuItem>
            <MenuItem
              onSelect={run(() => {
                ports.requestComment(rowId);
                onOpenPeek(rowId);
              })}
            >
              <IconComment size={15} /> Comment
            </MenuItem>
          </>
        )}
        <MenuItem onSelect={copy}>
          <IconLink size={15} /> Copy link <Hint keys="⌘L" />
        </MenuItem>
        <MenuItem onSelect={duplicate}>
          <IconCopy size={15} /> Duplicate <Hint keys="⌘D" />
        </MenuItem>
        <MenuSeparator />
        <MenuItem danger onSelect={trash}>
          <IconTrash size={15} /> Move to Trash <Hint keys="Del" />
        </MenuItem>
      </Menu>
    </Popover>
    </span>
  );
}
