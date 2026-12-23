import type { View, ViewId, ViewType } from "@tn/core/contracts";
import { IconPlus, Menu, MenuItem, Popover, ViewIcon, useAnchor } from "../../../../common/ui/index.ts";
import { databaseActions } from "../../store.ts";

const NEW_VIEW_TYPES: readonly ViewType[] = ["table", "board", "calendar", "list"];
const TYPE_LABEL: Record<ViewType, string> = { table: "Table", board: "Board", calendar: "Calendar", list: "List" };

export interface AddViewMenuProps {
  collectionId: View["collectionId"];
  hostPageId: View["hostPageId"];
  onSelectView: (id: ViewId) => void;
  /** A full-width "Add view" row (mobile view sheet) instead of the "+" icon. */
  row?: boolean;
}

/** "+" after the tabs: creates a table, board, calendar or list view on the same host as the active view. */
export function AddViewMenu({ collectionId, hostPageId, onSelectView, row = false }: AddViewMenuProps) {
  const menu = useAnchor();
  const add = (type: ViewType) => {
    menu.close();
    databaseActions.createView(collectionId, { name: TYPE_LABEL[type], type, hostPageId }).then(onSelectView, () => undefined);
  };
  return (
    <>
      {row ? (
        <button type="button" className="vs-add" onClick={menu.toggle}>
          <IconPlus size={20} /> Add view
        </button>
      ) : (
        <button type="button" className="icon-btn tiny view-tab-add" title="Add view" aria-label="Add view" onClick={menu.toggle}>
          <IconPlus size={12} />
        </button>
      )}
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={menu.close} width={200}>
          <Menu>
            {NEW_VIEW_TYPES.map((t) => (
              <MenuItem key={t} onSelect={() => add(t)}>
                <ViewIcon type={t} size={16} /> {TYPE_LABEL[t]}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      )}
    </>
  );
}
