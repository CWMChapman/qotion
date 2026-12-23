import type { ViewConfigParsed } from "@tn/core/contracts";
import { GROUPABLE_TYPES } from "@tn/core/domain";
import { IconClose, Popover } from "../../../../common/ui/index.ts";
import { type DbRef, databaseActions } from "../../store.ts";
import { useDefs, useViewConfig } from "./hooks.ts";
import { Picker } from "./Picker.tsx";
import { propertyOptions } from "./propertyOptions.tsx";
import "./GroupMenu.css";

type GroupSort = NonNullable<ViewConfigParsed["group"]>["sort"];
const SORTS: Array<{ value: GroupSort; label: string }> = [
  { value: "manual", label: "Manual" },
  { value: "ascending", label: "Ascending" },
  { value: "descending", label: "Descending" },
];

export interface GroupMenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  dbRef: DbRef;
}

export function GroupMenu({ anchor, onClose, dbRef }: GroupMenuProps) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={280} align="start">
      <GroupFields dbRef={dbRef} />
    </Popover>
  );
}

/** Group-by settings of a view: the property, hide-empty, and the group order. Saves the view. */
export function GroupFields({ dbRef }: { dbRef: DbRef }) {
  const config = useViewConfig(dbRef.viewId);
  const defs = useDefs(dbRef.collectionId);
  const groupable = defs.filter((d) => GROUPABLE_TYPES.has(d.type));
  const group = config?.group;
  const commit = (next: ViewConfigParsed["group"]) => databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, group: next }));
  const choose = (propertyId: string) => {
    const def = groupable.find((d) => d.id === propertyId);
    // The saved order names the previous property's options, so it is dropped with it.
    if (def !== undefined) commit({ propertyId: def.id, hideEmpty: group?.hideEmpty ?? false, sort: group?.sort ?? "manual" });
  };

  return (
    <div className="group-menu">
      <div className="group-row">
        <span>Group by</span>
        <Picker
          label="Group by property"
          value={group?.propertyId ?? ""}
          options={[{ value: "", label: "No grouping" }, ...propertyOptions(groupable)]}
          onPick={(id) => (id === "" ? commit(undefined) : choose(id))}
        />
      </div>
      {group !== undefined && (
        <>
          <div className="group-row">
            <span>Groups</span>
            <Picker label="Group sort" value={group.sort} options={SORTS} onPick={(x) => commit({ ...group, sort: SORTS.find((o) => o.value === x)?.value ?? "manual" })} />
          </div>
          <button type="button" role="switch" aria-checked={group.hideEmpty} className="group-row group-switch-row" onClick={() => commit({ ...group, hideEmpty: !group.hideEmpty })}>
            <span>Hide empty groups</span>
            <span className="group-switch" aria-hidden="true" />
          </button>
          <div className="menu-sep" />
          <button type="button" className="menu-item danger" onClick={() => commit(undefined)}>
            <IconClose size={12} /> Remove grouping
          </button>
        </>
      )}
    </div>
  );
}
