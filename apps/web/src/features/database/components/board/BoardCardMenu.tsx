import { Fragment } from "react";
import type { PropertyId } from "@tn/core/contracts";
import { type QueryRow, getValue, groupedOptions } from "@tn/core/domain";
import { copyLinkWithToast } from "../../../../common/clipboard/copyText.ts";
import { pagePath } from "../../../../common/routing/index.ts";
import { IconChevronRight, IconCopy, IconExpand, IconLink, IconTrash, Menu, MenuItem, MenuSeparator, Popover, useAnchor } from "../../../../common/ui/index.ts";
import { useAccountStore } from "../../../account/index.ts";
import { databaseActions } from "../../store.ts";
import { trashRowWithUndo } from "../row-actions/RowActionMenu.tsx";
import type { ViewRendererProps } from "../view-body/types.ts";

export interface BoardCardMenuProps {
  view: ViewRendererProps;
  row: QueryRow;
  groupBy: PropertyId;
  onClose: () => void;
}

function useRowUrl(rowId: string): string {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  return current !== null && workspace !== null ? pagePath({ n: String(current.index), slug: workspace.workspace.slug }, rowId) : `/p/${rowId}`;
}

/** The phone's card actions sheet. "Move to group…" is the touch way to do what a drag does on desktop. */
export function BoardCardMenu({ view, row, groupBy, onClose }: BoardCardMenuProps) {
  const { dbRef, schema, onOpen } = view;
  const groups = useAnchor();
  const path = useRowUrl(row.id);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    // Sheet events bubble through the React tree into the card, whose onClick opens the row.
    <span onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
      <Popover anchor={null} onClose={onClose}>
        <Menu>
          <MenuItem onSelect={run(() => onOpen(row.id))}>
            <IconExpand size={15} /> Open
          </MenuItem>
          <button type="button" role="menuitem" className="menu-item" onClick={groups.open}>
            <IconChevronRight size={15} /> Move to group…
          </button>
          <MenuSeparator />
          <MenuItem onSelect={run(() => void copyLinkWithToast(`${window.location.origin}${path}`))}>
            <IconLink size={15} /> Copy link
          </MenuItem>
          <MenuItem onSelect={run(() => void databaseActions.duplicateRow(row.id))}>
            <IconCopy size={15} /> Duplicate
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={run(() => trashRowWithUndo(row.id, dbRef.collectionId))}>
            <IconTrash size={15} /> Move to Trash
          </MenuItem>
        </Menu>
        {groups.isOpen && <GroupList anchor={groups.anchor} schema={schema} row={row} groupBy={groupBy} onClose={groups.close} onDone={onClose} />}
      </Popover>
    </span>
  );
}

interface GroupListProps {
  anchor: HTMLElement | null;
  schema: ViewRendererProps["schema"];
  row: QueryRow;
  groupBy: PropertyId;
  onClose: () => void;
  onDone: () => void;
}

/** Every option of the group property, status ones under their groups, plus "No <property>"; hidden empty columns are listed too. */
function GroupList({ anchor, schema, row, groupBy, onClose, onDone }: GroupListProps) {
  const def = schema.get(groupBy);
  const groups = def?.type === "select" || def?.type === "status" ? groupedOptions(def) : [];
  const value = getValue(row, groupBy, schema);
  const current = groups.some((g) => g.options.some((o) => o.id === value)) ? value : null;
  const pick = (id: string | null) => () => {
    // Sheet first: the patch moves the card to another column and unmounts this menu.
    onDone();
    if (id !== current) databaseActions.patchRow(row.id, { [groupBy]: id });
  };
  const item = (id: string | null, name: string) => (
    <MenuItem key={id ?? "none"} onSelect={pick(id)}>
      {name}
      {id === current && <span className="menu-check">✓</span>}
    </MenuItem>
  );
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <Menu>
        {groups.map((g) => (
          <Fragment key={g.id ?? "none"}>
            {g.name !== null && <div className="menu-heading">{g.name}</div>}
            {g.options.map((o) => item(o.id, o.name))}
          </Fragment>
        ))}
        {item(null, `No ${def?.name ?? "group"}`)}
      </Menu>
    </Popover>
  );
}
