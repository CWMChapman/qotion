import { useRef, useState } from "react";
import { type PropertyId, type PropertyType } from "@tn/core/contracts";
import { Popover, PropIcon, useAnchor } from "../../../../common/ui/index.ts";
import { databaseActions, databaseSelectors, databaseStore, type DbRef } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { SETTABLE_TYPES, TYPE_LABELS } from "./edits.ts";
import { DUPLICATE_NAME_TEXT, freeName, nameTaken } from "./propertyOps.ts";
import { type RelationPick, RelationTargetPicker } from "./RelationConfig.tsx";
import { type RollupDefConfig, RollupPickers } from "./RollupConfig.tsx";
import "./PropertyEditor.css";

type Picked = RelationPick | { title?: undefined; config: RollupDefConfig };

export interface AddPropertyButtonProps {
  dbRef: DbRef;
  label?: string;
  /** Called when this client adds a property, before it exists. */
  onAdd?: () => void;
}

function showColumn(dbRef: DbRef, id: PropertyId): void {
  for (const view of Object.values(databaseStore.getState().views)) {
    const ownTable = view.collectionId === dbRef.collectionId && view.hostPageId === null && view.config.type === "table";
    if (view.config.id !== dbRef.viewId && !ownTable) continue;
    databaseActions.updateView(view.config.id, (v) => (v.visible.includes(id) ? v : { ...v, visible: [...v.visible, id] }));
  }
}

/** Adds a property of a chosen type, then shows it in the current view and, as Notion does, every table view. */
export function AddPropertyButton({ dbRef, label = "+ Property", onAdd }: AddPropertyButtonProps) {
  const anchor = useAnchor();
  const ref = useRef<HTMLDivElement>(null);

  // "Relation" asks which database first, "Rollup" what to compute: the property exists only once that is picked.
  const [asking, setAsking] = useState<{ type: "relation" | "rollup"; name: string } | null>(null);

  const add = async (typed: string, type: PropertyType, picked?: Picked) => {
    anchor.close();
    onAdd?.();
    const defs = databaseSelectors.properties(databaseStore.getState(), dbRef.collectionId);
    const name = typed.trim() === "" ? freeName(picked?.title || TYPE_LABELS[type], defs) : typed.trim();
    // Only a formula needs a config here: the server fills in the starting config (a status gets its options,
    // a created/edited type gets none).
    const config = type === "formula" ? { formulaVersion: 1 as const, expression: "0" } : picked?.config;
    const id = await databaseActions.createProperty(dbRef.collectionId, { name, type, ...(config === undefined ? {} : { config }) }).catch(() => null);
    if (id === null) return;
    showColumn(dbRef, id);
    // The new column is the last one: bring it into view once it has rendered.
    requestAnimationFrame(() => {
      const scroller = ref.current?.closest(".database")?.querySelector(".table-scroll");
      if (scroller) scroller.scrollLeft = scroller.scrollWidth;
    });
  };

  return (
    <div className="prop-editor__add" ref={ref}>
      <button type="button" className="prop-editor__add-btn" aria-expanded={anchor.isOpen} onClick={(e) => {
        setAsking(null);
        anchor.toggle(e);
      }}>
        {label}
      </button>
      {anchor.isOpen && (
        <Popover anchor={anchor.anchor} onClose={anchor.close} width={240}>
          {asking === null ? (
            <NewProperty dbRef={dbRef} onPick={(name, type) => (type === "relation" || type === "rollup" ? setAsking({ type, name }) : void add(name, type))} />
          ) : asking.type === "relation" ? (
            <RelationTargetPicker onPick={(pick) => void add(asking.name, "relation", pick)} />
          ) : (
            <RollupPickers dbRef={dbRef} onComplete={(config) => void add(asking.name, "rollup", { config })} />
          )}
        </Popover>
      )}
    </div>
  );
}

function NewProperty({ dbRef, onPick }: { dbRef: DbRef; onPick: (name: string, type: PropertyType) => void }) {
  const [name, setName] = useState("");
  const defs = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId));
  const taken = name.trim() !== "" && nameTaken(name, defs);
  return (
    <>
      <div className="prop-menu__name">
        <input
          autoFocus
          aria-label="New property name"
          placeholder="Property name"
          enterKeyHint="done"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || e.key !== "Enter") return;
            e.preventDefault();
            if (name.trim() !== "" && !taken) onPick(name, "text");
          }}
        />
      </div>
      {taken && (
        <div role="alert" className="prop-menu__error">
          {DUPLICATE_NAME_TEXT}
        </div>
      )}
      <div className="menu-heading">Type</div>
      <ul className="prop-editor__type-menu" aria-label="Property types">
        {SETTABLE_TYPES.map((t) => (
          <li key={t}>
            <button type="button" className="menu-item" onClick={() => !taken && onPick(name, t)}>
              <PropIcon type={t} size={16} />
              {TYPE_LABELS[t]}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
