import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { type OptionId, type PropertyDef, type PropertyDefParsed, type SelectOption } from "@tn/core/contracts";
import { groupedOptions, optionsOf } from "@tn/core/domain";
import { Popover } from "../../../../common/ui/index.ts";
import { databaseActions } from "../../store.ts";
import { onListKey } from "./listKeys.ts";
import { OptionActions } from "../property-editor/OptionActions.tsx";
import { Pill } from "./Pill.tsx";
import { StatusPill } from "./StatusPill.tsx";
import "./OptionMenu.css";

/** The name "Create option" would add for this query, or null when there is nothing new to create. */
function creatableName(query: string, options: readonly SelectOption[]): string | null {
  const name = query.trim();
  if (name === "" || name.length > 100) return null;
  return options.some((o) => o.name.toLowerCase() === name.toLowerCase()) ? null : name;
}

/** What Enter can act on: the matching options, then the create row. An index outside the list does nothing. */
function keyboardItems(options: readonly SelectOption[], pick: (o: SelectOption) => void, create: (() => void) | null): Array<() => void> {
  const items = options.map((o) => () => pick(o));
  return create === null ? items : [...items, create];
}

interface CreateRowProps {
  name: string;
  active: boolean;
  onHover: () => void;
  onCreate: () => void;
}

function CreateRow({ name, active, onHover, onCreate }: CreateRowProps) {
  return (
    <button type="button" className={`menu-item menu-create${active ? " active" : ""}`} onMouseEnter={onHover} onClick={onCreate}>
      Create option &quot;{name}&quot;
    </button>
  );
}

export interface OptionMenuProps {
  def: PropertyDefParsed;
  /** Multi-select: the picked ids; picking toggles one and keeps the menu open. */
  multi?: { selected: OptionId[]; onChange: (next: OptionId[]) => void };
  /** Currently selected option id, or null. */
  selected: string | null;
  /** `null` clears the value. */
  onPick: (optionId: OptionId | null) => void;
  onClose: () => void;
  anchor: HTMLElement | null;
  /** Creates an option with this name and resolves to its id once it is saved. Omit to disallow creating. */
  onCreateOption?: (name: string) => Promise<OptionId>;
}

/** Calls the latest render's `fn`, for use after an await. */
function useLatestCall<A>(fn: (arg: A) => void): (arg: A) => void {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  return useCallback((arg: A) => latest.current(arg), []);
}

/** The picked options of a multi-select, and picking one on or off. Empty and inert for the single-value types. */
function multiPicks(multi: OptionMenuProps["multi"], all: readonly SelectOption[], done: () => void) {
  const selected = multi?.selected ?? [];
  return {
    picked: selected.flatMap((id) => all.find((o) => o.id === id) ?? []),
    toggle: (id: OptionId) => {
      multi?.onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
      done();
    },
  };
}

/** Select, multi-select and status option picker with search. Status options are grouped by their fixed status group. */
export function OptionMenu({ def, multi, selected, onPick, onClose, anchor, onCreateOption }: OptionMenuProps) {
  const all = optionsOf(def);
  const isStatus = def.type === "status";
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const flat = all.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase()));
  const current = selected === null ? undefined : all.find((o) => o.id === selected);

  const { picked, toggle } = multiPicks(multi, all, () => {
    setQuery("");
    setActive(0);
  });

  // Creating an option toggles it after a request, when more may have been picked.
  const toggleLatest = useLatestCall(toggle);

  const pick = (o: SelectOption | undefined) => {
    if (multi !== undefined) {
      if (o !== undefined) toggle(o.id);
      return;
    }
    onPick(o ? o.id : null);
    onClose();
  };
  const newName = onCreateOption === undefined ? null : creatableName(query, all);
  const canCreate = newName !== null;
  const create = async () => {
    if (onCreateOption === undefined || newName === null) return;
    // The store reports a failed save as a notice; nothing is picked when the option was not saved.
    const id = await onCreateOption(newName).catch(() => null);
    if (id === null) return;
    if (multi !== undefined) return toggleLatest(id);
    onPick(id);
    onClose();
  };

  const items = keyboardItems(flat, pick, canCreate ? () => void create() : null);
  const highlighted = Math.min(active, items.length - 1);

  // The store reports a failed save as a notice.
  const saveConfig = (config: PropertyDef["config"]) => {
    if (def.type !== "select" && def.type !== "multi_select" && def.type !== "status") return;
    void databaseActions.updateProperty(def.id, { name: def.name, type: def.type, config }).catch(() => undefined);
  };

  const renderOption = (o: SelectOption) => {
    const index = flat.indexOf(o);
    return (
      <div key={o.id} className="option-row">
        <button type="button" className={`menu-item${index === highlighted ? " active" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => pick(o)}>
          {isStatus ? <StatusPill option={o} /> : <Pill option={o} />}
          {(o.id === selected || picked.includes(o)) && <span className="menu-check">✓</span>}
        </button>
        {(def.type === "select" || def.type === "multi_select" || def.type === "status") && <OptionActions def={def} option={o} onSave={saveConfig} />}
      </div>
    );
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={280} className="option-menu">
      <div className="option-search">
        {/* As Notion: a status shows its value here but cannot be removed. */}
        {picked.map((o) => (
          <Pill key={o.id} option={o} onRemove={() => toggle(o.id)} />
        ))}
        {current && (isStatus ? <StatusPill option={current} /> : <Pill option={current} onRemove={() => pick(undefined)} />)}
        <input
          autoFocus
          maxLength={100}
          placeholder={current || picked.length > 0 ? "" : "Search for an option..."}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => onListKey(e, { items, highlighted, setActive })}
        />
      </div>
      <div className="menu-scroll">
        {def.type === "status" ? (
          groupedOptions(def).map((g) => {
            const opts = g.options.filter((o) => flat.includes(o));
            if (opts.length === 0) return null;
            return (
              <div key={g.id ?? "none"}>
                {g.name !== null && <div className="menu-heading">{g.name}</div>}
                {opts.map(renderOption)}
              </div>
            );
          })
        ) : (
          <>
            <div className="menu-heading">Select an option or create one</div>
            {flat.map(renderOption)}
          </>
        )}
        {flat.length === 0 && !canCreate && <div className="menu-empty">No options match</div>}
        {newName !== null && <CreateRow name={newName} active={highlighted === flat.length} onHover={() => setActive(flat.length)} onCreate={() => void create()} />}
      </div>
    </Popover>
  );
}
