import type { PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import { PropIcon, ReorderHandle, movedBy } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";
import { reorderVisible } from "../property-editor/propertyOps.ts";
import { useDefs, useViewConfig } from "./hooks.ts";

/** Shown properties (title pinned first, the rest drag to reorder), then the hidden ones. The title cannot be hidden. */
export function PropertyVisibility({ dbRef }: { dbRef: DbRef }) {
  const defs = useDefs(dbRef.collectionId);
  const visible = useViewConfig(dbRef.viewId)?.visible ?? [];
  const byId = new Map(defs.map((d) => [d.id, d]));
  const inView = visible.flatMap((id) => byId.get(id) ?? []);
  const pinned = inView.filter((d) => d.type === "title");
  const movable = inView.filter((d) => d.type !== "title");
  const hidden = defs.filter((d) => !visible.includes(d.id));
  const titleIds = defs.filter((d) => d.type === "title").map((d) => d.id);
  const set = (next: (now: PropertyId[]) => PropertyId[]) => databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, visible: next(c.visible) }));
  const showAll = () => set((now) => [...now, ...defs.map((d) => d.id).filter((id) => !now.includes(id))]);
  const toggle = (d: PropertyDefParsed, on: boolean) => set((now) => (on ? [...now, d.id] : now.filter((id) => id !== d.id)));
  const move = (from: number, to: number) => reorderVisible(dbRef, [...pinned.map((d) => d.id), ...movedBy(movable.map((d) => d.id), from, to)]);
  return (
    <>
      <div className="view-settings-all">
        <button type="button" className="link-btn" onClick={showAll}>
          Show all
        </button>
        <button type="button" className="link-btn" onClick={() => set(() => titleIds)}>
          Hide all
        </button>
      </div>
      <div className="menu-scroll">
        <div className="view-settings-heading">Shown</div>
        <ul className="view-settings-props" aria-label="Shown properties">
          {pinned.map((d) => (
            <li key={d.id} className="view-settings-prop view-settings-prop--plain">
              <Row def={d} shown onToggle={() => toggle(d, false)} />
            </li>
          ))}
          {movable.map((d, index) => (
            <li key={d.id} className="view-settings-prop" data-reorder-row>
              <ReorderHandle name={d.name} index={index} onMove={(to) => move(index, to)} />
              <Row def={d} shown onToggle={() => toggle(d, false)} />
            </li>
          ))}
        </ul>
        {hidden.length > 0 && (
          <>
            <div className="view-settings-heading">Hidden</div>
            <ul className="view-settings-props" aria-label="Hidden properties">
              {hidden.map((d) => (
                <li key={d.id} className="view-settings-prop view-settings-prop--plain">
                  <Row def={d} shown={false} onToggle={() => toggle(d, true)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function Row({ def, shown, onToggle }: { def: PropertyDefParsed; shown: boolean; onToggle: () => void }) {
  return (
    <>
      <PropIcon type={def.type} size={14} />
      <span className="view-settings-prop-name">{def.name}</span>
      <button
        type="button"
        className={`pv-toggle${shown ? "" : " view-settings-off"}`}
        aria-pressed={shown}
        aria-label={`${shown ? "Hide" : "Show"} ${def.name}`}
        disabled={def.type === "title"}
        onClick={onToggle}
      >
        <Eye off={!shown} />
      </button>
    </>
  );
}

function Eye({ off }: { off: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2.5 10S5 4.8 10 4.8 17.5 10 17.5 10 15 15.2 10 15.2 2.5 10 2.5 10z" />
      <circle cx="10" cy="10" r="2.2" />
      {off && <path d="M3.5 16.5 16.5 3.5" />}
    </svg>
  );
}
