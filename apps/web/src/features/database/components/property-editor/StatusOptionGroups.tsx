import { useState } from "react";
import { OptionId, type PropertyDef, type SelectOption, type StatusGroupId } from "@tn/core/contracts";
import { type OptionGroup, groupedOptions, optionsOf } from "@tn/core/domain";
import { IconPlus, ReorderHandle } from "../../../../common/ui/index.ts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { randomUuid } from "../../../../common/id/randomUuid.ts";
import { Pill } from "../values/Pill.tsx";
import { nextOptionColor, withOption } from "../values/option-config.ts";
import { type OptionsDef, groupsWithout, placeStatusOption, statusDropTarget } from "./edits.ts";
import { NewOption } from "./NewOption.tsx";
import { OptionActions } from "./OptionActions.tsx";
import "./PropertyEditor.css";
import "../values/OptionMenu.css";

type StatusDef = Extract<OptionsDef, { type: "status" }>;

export interface StatusOptionGroupsProps {
  def: StatusDef;
  /** Receives the whole next config; the parent writes it. */
  onSave: (config: PropertyDef["config"]) => void;
}

type Row = { kind: "heading"; group: OptionGroup } | { kind: "option"; option: SelectOption };

/** One flat run of rows: each group's heading, then its options. The drag handles count rows in this order. */
function rowsOf(groups: readonly OptionGroup[]): Row[] {
  return groups.flatMap((group): Row[] => [
    ...(group.name === null ? [] : [{ kind: "heading" as const, group }]),
    ...group.options.map((option) => ({ kind: "option" as const, option })),
  ]);
}

/**
 * The option list of a status: all three groups (empty ones too) with their own add button. Dragging an
 * option, or Alt+Up / Alt+Down on its handle, moves it inside its group or into another one.
 */
export function StatusOptionGroups({ def, onSave }: StatusOptionGroupsProps) {
  const [adding, setAdding] = useState<StatusGroupId | null>(null);
  const mobile = useIsMobile();
  const options = optionsOf(def);
  const rows = rowsOf(groupedOptions(def, { keepEmpty: true }));

  const add = (group: StatusGroupId, typed: string) => {
    const name = typed.trim();
    if (name === "" || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return;
    const config = withOption(def, { id: OptionId.parse(randomUuid()), name, color: nextOptionColor(options.length) }, group);
    if (config !== null) onSave(config);
  };
  const move = (id: string) => (to: number) => {
    const config = placeStatusOption(def, id, statusDropTarget(groupsWithout(def, id), to));
    if (config !== null) onSave(config);
  };

  return (
    <div className="prop-editor__options">
      <div className="prop-editor__options-head">
        <span className="prop-editor__label">Options</span>
      </div>
      <ul className="prop-editor__option-list" data-reorder-scope>
        {rows.map((row, index) =>
          row.kind === "heading" ? (
            <GroupHeading key={row.group.id} group={row.group} adding={adding === row.group.id} onAdd={add} onAdding={setAdding} />
          ) : (
            <li key={row.option.id} className="prop-editor__option" data-reorder-row>
              {!mobile && <ReorderHandle name={row.option.name} index={index} onMove={move(row.option.id)} />}
              {mobile && <span className={`option-swatch pill--${row.option.color}`} />}
              {mobile ? <span className="prop-editor__option-name">{row.option.name}</span> : <Pill option={row.option} />}
              <OptionActions def={def} option={row.option} onSave={onSave} reorder={mobile} />
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

interface GroupHeadingProps {
  group: OptionGroup;
  adding: boolean;
  onAdd: (group: StatusGroupId, name: string) => void;
  onAdding: (group: StatusGroupId | null) => void;
}

function GroupHeading({ group, adding, onAdd, onAdding }: GroupHeadingProps) {
  const id = group.id;
  if (id === null) return null;
  return (
    <>
      <li className="prop-editor__group" data-reorder-row>
        <span>{group.name}</span>
        <button type="button" className="prop-editor__option-add" aria-label={`Add an option to ${group.name ?? id}`} onClick={() => onAdding(id)}>
          <IconPlus size={14} />
        </button>
      </li>
      {adding && (
        <li className="prop-editor__option">
          <NewOption onAdd={(name) => onAdd(id, name)} onClose={() => onAdding(null)} />
        </li>
      )}
    </>
  );
}
