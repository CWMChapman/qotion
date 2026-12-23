import { type PropertyDefParsed, type QuickFilter, isUnsupported } from "@tn/core/contracts";
import { findOption, groupedOptions, optionsOf, type Schema, schemaOf } from "@tn/core/domain";
import { useMemo } from "react";
import { IconChevronDown, IconClose, IconPlus, Popover, useAnchor } from "../../../../common/ui/index.ts";
import { type DbRef, databaseActions } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { Checkbox } from "../values/Checkbox.tsx";
import { Pill } from "../values/Pill.tsx";
import { StatusPill } from "../values/StatusPill.tsx";
import { useDefs, useViewConfig } from "./hooks.ts";
import { PropertySearch } from "./PropertySearch.tsx";
import { randomUuid } from "../../../../common/id/randomUuid.ts";

export interface QuickChipProps {
  dbRef: DbRef;
}

/** Filter-bar quick filters: one chip per readable definition, plus a menu to add one. Selections are local to this device. */
export function QuickChip({ dbRef }: QuickChipProps) {
  const config = useViewConfig(dbRef.viewId);
  const defs = useDefs(dbRef.collectionId);
  const schema = useMemo(() => schemaOf(defs), [defs]);
  const quick = useDatabase((s) => s.local[dbRef.viewId]?.quick ?? NO_QUICK);
  const setValues = (id: string, values: string[]) => databaseActions.setQuick(dbRef.viewId, { ...quick, [id]: values });
  const remove = (id: string) =>
    databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, quickFilters: c.quickFilters.filter((q) => isUnsupported(q) || q.id !== id) }));
  return (
    <>
      {(config?.quickFilters ?? []).map((q) =>
        isUnsupported(q) ? null : (
          <QuickFilterChip key={q.id} q={q} schema={schema} values={quick[q.id] ?? []} onChange={(v) => setValues(q.id, v)} onRemove={() => remove(q.id)} />
        ),
      )}
      <AddQuickChip dbRef={dbRef} defs={defs} />
    </>
  );
}

const NO_QUICK: Record<string, string[]> = {};

interface QuickFilterChipProps {
  q: QuickFilter;
  schema: Schema;
  values: string[];
  onChange: (values: string[]) => void;
  onRemove: () => void;
}

/** Chip text: the property name, then the one selected value, or how many are selected. */
function chipLabel(name: string, values: string[], labelOf: (v: string) => string): string {
  const [only] = values;
  if (values.length === 0) return name;
  if (values.length === 1 && only !== undefined) return `${name}: ${labelOf(only)}`;
  return `${name}: ${values.length} selected`;
}

/** One quick-filter chip: pick select options or status groups to narrow the rows. */
function QuickFilterChip({ q, schema, values, onChange, onRemove }: QuickFilterChipProps) {
  const a = useAnchor();
  const def = schema.get(q.propertyId);
  const name = def?.name ?? q.propertyId;
  const isGroup = q.operator === "status_is_group";
  const groups = def?.type === "status" ? def.config.groups : [];
  const options = optionsOf(def);
  const labelOf = (v: string): string => (isGroup ? groups.find((g) => g.id === v)?.name : findOption(def, v)?.name) ?? v;
  const label = chipLabel(name, values, labelOf);
  const toggle = (v: string) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  return (
    <>
      <button className={`chip ${values.length ? "active" : ""}`} onClick={a.toggle}>
        {label} <IconChevronDown size={10} />
      </button>
      {a.isOpen && (
        <Popover anchor={a.anchor} onClose={a.close} width={260}>
          <div className="menu-heading">
            {name} {isGroup ? "is in group" : "is"}
            {values.length > 0 && (
              <button className="link-btn" onClick={() => onChange([])}>
                Clear
              </button>
            )}
          </div>
          <div className="menu-scroll">
            {isGroup
              ? groups.map((g) => (
                  <div key={g.id} className="menu-item" onClick={() => toggle(g.id)}>
                    <Checkbox checked={values.includes(g.id)} label={g.name} />
                    <span className="menu-group-label">{g.name}</span>
                    <span className="menu-group-opts">
                      {options
                        .filter((o) => g.optionIds.includes(o.id))
                        .map((o) => (
                          <StatusPill key={o.id} option={o} />
                        ))}
                    </span>
                  </div>
                ))
              : groupedOptions(def).map((g) => (
                  <div key={g.id ?? "none"}>
                    {g.name !== null && <div className="menu-heading">{g.name}</div>}
                    {g.options.map((o) => (
                      <div key={o.id} className="menu-item" onClick={() => toggle(o.id)}>
                        <Checkbox checked={values.includes(o.id)} label={o.name} />
                        {def?.type === "status" ? <StatusPill option={o} /> : <Pill option={o} />}
                      </div>
                    ))}
                  </div>
                ))}
          </div>
          <div className="menu-sep" />
          <div className="menu-item danger" onClick={onRemove}>
            <IconClose size={12} /> Remove quick filter
          </div>
        </Popover>
      )}
    </>
  );
}

interface AddQuickChipProps {
  dbRef: DbRef;
  defs: PropertyDefParsed[];
}

/** Adds a quick-filter definition for a select or status property. Definitions are shared with the view. */
function AddQuickChip({ dbRef, defs }: AddQuickChipProps) {
  const a = useAnchor();
  const candidates = defs.filter((d) => d.type === "select" || d.type === "multi_select" || d.type === "status");
  const add = (def: PropertyDefParsed) => {
    const operator = def.type === "status" ? "status_is_group" : "enum_is";
    const quick: QuickFilter = { id: randomUuid(), propertyId: def.id, operator };
    databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, quickFilters: [...c.quickFilters, quick] }));
    a.close();
  };
  if (candidates.length === 0) return null;
  return (
    <>
      <button className="chip-add" onClick={a.toggle}>
        <IconPlus size={12} /> Quick filter
      </button>
      {a.isOpen && (
        <Popover anchor={a.anchor} onClose={a.close} width={220}>
          <PropertySearch label="Quick filter by" defs={candidates} onPick={add} />
        </Popover>
      )}
    </>
  );
}
