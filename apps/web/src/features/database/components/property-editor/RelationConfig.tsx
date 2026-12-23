// A relation property's settings: which database it links to, how many pages, and whether that one links back.
import { type CollectionId, type PropertyDef, PropertyId } from "@tn/core/contracts";
import { useEffect, useState } from "react";
import { randomUuid } from "../../../../common/id/randomUuid.ts";
import { fetchTargetState, type TargetState } from "../../relationApi.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import { Checkbox } from "../values/Checkbox.tsx";
import { Picker } from "../toolbar/Picker.tsx";
import "./PropertyEditor.css";

type RelationDef = Extract<PropertyDef, { type: "relation" }>;
type Database = { id: CollectionId; title: string };

export interface RelationPick {
  title: string;
  config: RelationDef["config"];
}

/** The databases this user can read; null while loading or when they could not be listed. */
function useDatabases(q: string): { list: Database[] | null; failed: boolean } {
  const [state, setState] = useState<{ list: Database[] | null; failed: boolean }>({ list: null, failed: false });
  useEffect(() => {
    let stale = false;
    databaseActions.listCollections(q === "" ? {} : { q }).then(
      (items) => !stale && setState({ list: items.map((i) => ({ id: i.id, title: i.title })), failed: false }),
      () => !stale && setState({ list: null, failed: true }),
    );
    return () => {
      stale = true;
    };
  }, [q]);
  return state;
}

export function RelationTargetPicker({ onPick }: { onPick: (pick: RelationPick) => void }) {
  const [q, setQ] = useState("");
  const { list, failed } = useDatabases(q.trim());
  return (
    <>
      <div className="prop-menu__name">
        <input autoFocus aria-label="Search for a database" placeholder="Link to which database?" maxLength={200} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul className="prop-editor__type-menu" aria-label="Databases">
        {(list ?? []).map((d) => (
          <li key={d.id}>
            <button type="button" className="menu-item" onClick={() => onPick({ title: d.title, config: { targetCollectionId: d.id, limit: "no_limit", pair: null } })}>
              {d.title || "Untitled"}
            </button>
          </li>
        ))}
      </ul>
      {failed && <div className="menu-empty">Databases need a connection</div>}
      {list?.length === 0 && <div className="menu-empty">No databases match</div>}
    </>
  );
}

/** The target database: by name when readable, else why it cannot be named. Null while loading. */
function useTarget(def: RelationDef): TargetState | null {
  const id = def.config.targetCollectionId;
  const { list, failed } = useDatabases("");
  const listed = list?.find((d) => d.id === id)?.title;
  // The list is capped: a database this session has already read counts as there.
  const title = listed ?? databaseStore.getState().collections[id]?.title;
  const [asked, setAsked] = useState<TargetState | null>(null);
  const ask = title === undefined && (list !== null || failed);
  useEffect(() => {
    if (!ask) return;
    let stale = false;
    void fetchTargetState(id).then((state) => !stale && setAsked(state));
    return () => {
      stale = true;
    };
  }, [id, ask]);
  return title === undefined ? asked : { kind: "live", title };
}

function targetNote(target: TargetState): string {
  if (target.kind === "live") return `Related to ${target.title || "Untitled"}`;
  if (target.kind === "trashed") return "Database in Trash";
  return target.kind === "no_access" ? "Related to a database you can't access" : "Related database";
}

export function RelationTargetNote({ def }: { def: RelationDef }) {
  const target = useTarget(def);
  return target === null ? null : <div className="menu-heading">{targetNote(target)}</div>;
}

export function RelationSettings({ def, save }: { def: RelationDef; save: (config: PropertyDef["config"]) => void }) {
  const target = useTarget(def);
  const title = target?.kind === "live" ? target.title : "";
  const twoWay = def.config.pair !== null;
  return (
    <>
      <RelationTargetNote def={def} />
      <div className="prop-editor__row">
        <span className="prop-editor__label">Limit</span>
        <Picker
          label="Limit"
          value={def.config.limit}
          options={[
            { value: "no_limit", label: "No limit" },
            { value: "one", label: "1 page" },
          ]}
          onPick={(v) => save({ ...def.config, limit: v === "one" ? "one" : "no_limit" })}
        />
      </div>
      <div className="prop-editor__row">
        <span className="prop-editor__label">{`Show on ${title || "linked database"}`}</span>
        <Checkbox
          label="Two-way relation"
          checked={twoWay}
          // The id only asks for the other side: the server makes it, or adopts one waiting for this property.
          onChange={(on) => save({ ...def.config, pair: on ? { propertyId: PropertyId.parse(randomUuid()) } : null })}
        />
      </div>
    </>
  );
}
