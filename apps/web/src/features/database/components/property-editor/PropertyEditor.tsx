import { useEffect, useRef, useState } from "react";
import { type PropertyDef, type PropertyId, type PropertyType, NumberFormat, isComputedPropertyType } from "@tn/core/contracts";
import { type DbState, type DbRef, databaseActions, databaseSelectors } from "../../store.ts";
import { Picker } from "../toolbar/Picker.tsx";
import { useDatabase } from "../../useStore.ts";
import { PropertyFormula } from "./PropertyFormula.tsx";
import { PropertyOptions } from "./PropertyOptions.tsx";
import { RelationSettings } from "./RelationConfig.tsx";
import { RollupPickers } from "./RollupConfig.tsx";
import { SETTABLE_TYPES, TYPE_LABELS, defaultConfig, setNumberFormat } from "./edits.ts";
import { deletePropertyWithUndo, DUPLICATE_NAME_TEXT, nameTaken } from "./propertyOps.ts";
import "./PropertyEditor.css";

export interface PropertyEditorProps {
  dbRef: DbRef;
  propertyId: PropertyId;
  /** Lets the host confirm before deleting; without it the button deletes directly. */
  onDelete?: () => void;
}

const NUMBER_FORMAT_LABELS: Record<NumberFormat, string> = { number: "Number", number_with_commas: "Number with commas", percent: "Percent" };

/** Rows that hold a value for the property: switching its type converts exactly these. */
const valueRows = (s: DbState, collectionId: DbRef["collectionId"], propertyId: PropertyId): number =>
  (s.rowIdsByCollection[collectionId] ?? []).filter((id) => s.rows[id]?.props[propertyId] !== undefined).length;

/** Types that cannot be switched away from, with the reason shown on hover. */
const FIXED_TYPES: ReadonlyMap<PropertyType, string | undefined> = new Map([
  ["title", undefined],
  ["relation", "Can't change the type of a relation"],
  ["rollup", "Can't change the type of a rollup"],
]);

/**
 * Edits one property of a database: name, type, options, number format, formula, and delete (not for the title).
 * Each change is one `updateProperty` call with the whole next definition; the store reports a failed save.
 */
export function PropertyEditor({ dbRef, propertyId, onDelete }: PropertyEditorProps) {
  const defs = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId));
  const def = defs.find((d) => d.id === propertyId);
  const rows = useDatabase((s) => valueRows(s, dbRef.collectionId, propertyId));
  const [pendingType, setPendingType] = useState<PropertyType | null>(null);
  if (def === undefined) return null;

  // The store reports a failed save as a notice, so the rejection is not handled again here.
  const update = (config: PropertyDef["config"], type: PropertyType = def.type, name: string = def.name) =>
    databaseActions.updateProperty(def.id, { name, type, config });
  const save = (config: PropertyDef["config"], type?: PropertyType, name?: string) => void update(config, type, name).catch(() => undefined);
  const switchType = (type: PropertyType) => {
    if (type === def.type) return;
    // A computed property has no stored values to lose (leftovers are dropped on conversion).
    if (rows > 0 && !isComputedPropertyType(def.type)) return setPendingType(type);
    save(defaultConfig(type), type);
  };

  return (
    <div className="prop-editor">
      <NameField name={def.name} taken={(name) => nameTaken(name, defs, def.id)} onSave={(name) => save(def.config, def.type, name)} />
      <div className="prop-editor__row">
        <span className="prop-editor__label">Type</span>
        {FIXED_TYPES.has(def.type) ? (
          <span title={FIXED_TYPES.get(def.type)}>{TYPE_LABELS[def.type]}</span>
        ) : (
          <Picker label="Property type" value={def.type} options={SETTABLE_TYPES.filter((t) => t !== "relation" && t !== "rollup").map((t) => ({ value: t, label: TYPE_LABELS[t] }))} onPick={(v) => switchType(parsedType(v))} />
        )}
      </div>
      {pendingType !== null && (
        <div className="prop-editor__confirm" role="alert">
          <span>
            {pendingType === "formula"
              ? `Changing the type replaces the values in ${rows} ${rows === 1 ? "row" : "rows"} with the formula.`
              : isComputedPropertyType(pendingType)
                ? `Values in ${rows} ${rows === 1 ? "row" : "rows"} will be replaced by the ${TYPE_LABELS[pendingType].toLowerCase()}.`
                : `Changing the type converts the values in ${rows} ${rows === 1 ? "row" : "rows"} to ${TYPE_LABELS[pendingType]}.`}
          </span>
          <div className="prop-editor__confirm-actions">
            <button type="button" className="btn-ghost prop-editor__cancel" onClick={() => setPendingType(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="prop-editor__danger"
              onClick={() => {
                save(defaultConfig(pendingType), pendingType);
                setPendingType(null);
              }}
            >
              Change type
            </button>
          </div>
        </div>
      )}
      <TypeSettings dbRef={dbRef} def={def} save={save} update={update} defs={defs} />
      {def.type !== "title" && (
        <button type="button" className="prop-editor__delete" onClick={onDelete ?? (() => deletePropertyWithUndo(dbRef, def))}>
          Delete property
        </button>
      )}
    </div>
  );
}

function parsedType(value: string): PropertyType {
  return SETTABLE_TYPES.find((t) => t === value) ?? "text";
}

function NameField({ name, taken, onSave }: { name: string; taken: (name: string) => boolean; onSave: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  // What the user typed and has not been saved yet; null leaves a remote rename alone.
  const typed = useRef<string | null>(null);
  const isDuplicate = (value: string) => value.trim().toLowerCase() !== name.toLowerCase() && taken(value);
  const duplicate = isDuplicate(draft);
  const commit = () => {
    if (typed.current === null) return;
    const next = typed.current.trim().slice(0, 100);
    if (next !== "" && next !== name && isDuplicate(next)) return;
    typed.current = null;
    if (next === "" || next === name) return setDraft(name);
    onSave(next);
  };
  // Click-outside and Escape unmount the panel without a blur: save from the cleanup, with the latest closure.
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  useEffect(() => () => latest.current(), []);
  return (
    <label className="prop-editor__field">
      <span className="prop-editor__label">Name</span>
      <input
        aria-label="Property name"
        enterKeyHint="done"
        value={draft}
        onChange={(e) => {
          typed.current = e.target.value;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") commit();
        }}
      />
      {duplicate && (
        <span role="alert" className="prop-editor__error">
          {DUPLICATE_NAME_TEXT}
        </span>
      )}
    </label>
  );
}

interface TypeSettingsProps {
  dbRef: DbRef;
  def: PropertyDef;
  defs: readonly PropertyDef[];
  save: (config: PropertyDef["config"]) => void;
  update: (config: PropertyDef["config"]) => Promise<void>;
}

/** The part of the panel that depends on the property's type. */
function TypeSettings({ dbRef, def, defs, save, update }: TypeSettingsProps) {
  if (def.type === "select" || def.type === "multi_select" || def.type === "status") return <PropertyOptions def={def} onSave={save} />;
  if (def.type === "relation") return <RelationSettings def={def} save={save} />;
  if (def.type === "rollup") return <RollupPickers key={def.id} dbRef={dbRef} initial={def.config} onComplete={save} />;
  if (def.type === "formula") return <PropertyFormula key={def.id} def={def} defs={defs} onSave={update} />;
  if (def.type === "number") {
    return (
      <div className="prop-editor__row">
        <span className="prop-editor__label">Number format</span>
        <Picker
          label="Number format"
          value={def.config.format}
          options={NumberFormat.options.map((f) => ({ value: f, label: NUMBER_FORMAT_LABELS[f] }))}
          onPick={(v) => {
            const format = NumberFormat.safeParse(v);
            const config = format.success ? setNumberFormat(def, format.data) : null;
            if (config !== null) save(config);
          }}
        />
      </div>
    );
  }
  return null;
}
