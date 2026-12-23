// A rollup's three choices, in Notion's order: the relation, a property of the linked database, the calculation.
import { type PropertyDef, type PropertyDefParsed, type PropertyId, RollupFunction } from "@tn/core/contracts";
import { rollupFunctionsFor } from "@tn/core/domain";
import { useEffect, useState } from "react";
import { databaseActions, databaseSelectors, type DbRef } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { Picker } from "../toolbar/Picker.tsx";
import "./PropertyEditor.css";

export type RollupDefConfig = Extract<PropertyDef, { type: "rollup" }>["config"];

type Group = "Show" | "Count" | "Percent" | "Math" | "Date";

const FUNCTIONS: Readonly<Record<RollupFunction, readonly [Group, string]>> = {
  show_original: ["Show", "Show original"], show_unique: ["Show", "Show unique values"],
  count_all: ["Count", "Count all"], count_values: ["Count", "Count values"], count_unique: ["Count", "Count unique values"],
  count_empty: ["Count", "Count empty"], count_not_empty: ["Count", "Count not empty"], checked: ["Count", "Checked"], unchecked: ["Count", "Unchecked"],
  percent_empty: ["Percent", "Percent empty"], percent_not_empty: ["Percent", "Percent not empty"], percent_checked: ["Percent", "Percent checked"],
  sum: ["Math", "Sum"], average: ["Math", "Average"], median: ["Math", "Median"], min: ["Math", "Min"], max: ["Math", "Max"], range: ["Math", "Range"],
  earliest_date: ["Date", "Earliest date"], latest_date: ["Date", "Latest date"], date_range: ["Date", "Date range"],
};
const GROUPS: readonly Group[] = ["Show", "Count", "Percent", "Math", "Date"];

function functionOptions(type: PropertyDefParsed["type"] | undefined) {
  const allowed = type === undefined ? [] : rollupFunctionsFor(type);
  return GROUPS.flatMap((group) => allowed.filter((fn) => FUNCTIONS[fn][0] === group).map((fn) => ({ value: fn, label: FUNCTIONS[fn][1], group })));
}

/** The properties of the linked database a rollup can read; loads the database when this session has not. */
function useTargetDefs(target: DbRef["collectionId"] | undefined) {
  const status = useDatabase((s) => (target === undefined ? undefined : databaseSelectors.status(s, target)));
  const defs = useDatabase((s) => (target === undefined || s.properties[target] === undefined ? undefined : databaseSelectors.properties(s, target)));
  useEffect(() => {
    if (target !== undefined && status === undefined) void databaseActions.loadCollection(target);
  }, [target, status]);
  return { defs: (defs ?? []).filter((d) => rollupFunctionsFor(d.type).length > 0), unreadable: status === "not_found" };
}

type Draft = { relationPropertyId?: PropertyId; targetPropertyId?: PropertyId; function?: RollupFunction };

/** `onComplete` runs each time all three are chosen. */
export function RollupPickers({ dbRef, initial, onComplete }: { dbRef: DbRef; initial?: RollupDefConfig; onComplete: (config: RollupDefConfig) => void }) {
  const [draft, setDraft] = useState<Draft>(initial ?? {});
  const relations = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId)).filter((d) => d.type === "relation");
  const relation = relations.find((d) => d.id === draft.relationPropertyId);
  const target = useTargetDefs(relation?.config.targetCollectionId);
  const property = target.defs.find((d) => d.id === draft.targetPropertyId);

  const change = (next: Draft) => {
    setDraft(next);
    const { relationPropertyId, targetPropertyId, function: fn } = next;
    if (relationPropertyId === undefined || targetPropertyId === undefined || fn === undefined) return;
    // The pickers do not edit the number format (REST can set it), so the stored one is carried over.
    const numberFormat = initial?.numberFormat;
    onComplete({ rollupVersion: 1, relationPropertyId, targetPropertyId, function: fn, ...(numberFormat === undefined ? {} : { numberFormat }) });
  };
  const pickProperty = (id: string) => {
    const next = target.defs.find((d) => d.id === id);
    if (next === undefined) return;
    const keep = draft.function !== undefined && rollupFunctionsFor(next.type).includes(draft.function) ? draft.function : undefined;
    change({ ...(relation === undefined ? {} : { relationPropertyId: relation.id }), targetPropertyId: next.id, ...(keep === undefined ? {} : { function: keep }) });
  };

  if (relations.length === 0) return <div className="menu-empty">Add a relation first</div>;
  return (
    <>
      <div className="prop-editor__row">
        <span className="prop-editor__label">Relation</span>
        <Picker
          label="Relation"
          value={draft.relationPropertyId ?? ""}
          options={relations.map((d) => ({ value: d.id, label: d.name }))}
          onPick={(id) => {
            const next = relations.find((d) => d.id === id);
            if (next !== undefined && next.id !== draft.relationPropertyId) change({ relationPropertyId: next.id });
          }}
        />
      </div>
      <div className="prop-editor__row">
        <span className="prop-editor__label">Property</span>
        <Picker label="Rollup property" value={draft.targetPropertyId ?? ""} options={target.defs.map((d) => ({ value: d.id, label: d.name }))} onPick={pickProperty} />
      </div>
      <div className="prop-editor__row">
        <span className="prop-editor__label">Calculate</span>
        <Picker
          label="Calculate"
          value={draft.function ?? ""}
          options={functionOptions(property?.type)}
          onPick={(value) => {
            const fn = RollupFunction.safeParse(value);
            if (fn.success) change({ ...draft, function: fn.data });
          }}
        />
      </div>
      {target.unreadable && <div className="menu-empty">You can't access the linked database</div>}
    </>
  );
}
