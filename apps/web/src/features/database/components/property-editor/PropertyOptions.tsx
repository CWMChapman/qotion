import { type PointerEvent, useRef, useState } from "react";
import { OptionId, type PropertyDef } from "@tn/core/contracts";
import { optionsOf } from "@tn/core/domain";
import { IconDrag, IconPlus } from "../../../../common/ui/index.ts";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { randomUuid } from "../../../../common/id/randomUuid.ts";
import { NewOption } from "./NewOption.tsx";
import { StatusOptionGroups } from "./StatusOptionGroups.tsx";
import { Pill } from "../values/Pill.tsx";
import { nextOptionColor, withOption } from "../values/option-config.ts";
import { type OptionsDef, moveOption, setOptions } from "./edits.ts";
import { OptionActions } from "./OptionActions.tsx";
import "./PropertyEditor.css";
import "../values/OptionMenu.css";

export interface PropertyOptionsProps {
  def: OptionsDef;
  /** Receives the whole next config; the parent writes it. */
  onSave: (config: PropertyDef["config"]) => void;
}

/** The option list of a select, multi-select or status: add, drag to reorder, and a per-option menu. A status lists them under its groups. */
export function PropertyOptions({ def, onSave }: PropertyOptionsProps) {
  if (def.type === "status") return <StatusOptionGroups def={def} onSave={onSave} />;
  return <FlatOptions def={def} onSave={onSave} />;
}

function FlatOptions({ def, onSave }: PropertyOptionsProps) {
  const options = optionsOf(def);
  const [adding, setAdding] = useState(false);
  const mobile = useIsMobile();
  const list = useRef<HTMLUListElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);

  const add = (typed: string) => {
    const name = typed.trim();
    if (name === "" || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return;
    const config = withOption(def, { id: OptionId.parse(randomUuid()), name, color: nextOptionColor(options.length) });
    if (config !== null) onSave(config);
  };

  // The dragged row takes the place of the row under the pointer; the order is written on release.
  const drop = (e: PointerEvent) => {
    const rows = [...(list.current?.children ?? [])];
    const from = options.findIndex((o) => o.id === dragged);
    setDragged(null);
    if (from < 0) return;
    const above = rows.filter((row) => row.getBoundingClientRect().bottom < e.clientY).length;
    const to = Math.min(above, options.length - 1);
    if (to === from) return;
    const next = [...options];
    next.splice(to, 0, ...next.splice(from, 1));
    const config = setOptions(def, next);
    if (config !== null) onSave(config);
  };

  return (
    <div className="prop-editor__options">
      <div className="prop-editor__options-head">
        <span className="prop-editor__label">Options</span>
        {!mobile && (
          <button type="button" className="prop-editor__option-add" aria-label="Add an option" onClick={() => setAdding(true)}>
            <IconPlus size={14} />
          </button>
        )}
      </div>
      {!mobile && adding && <NewOption onAdd={add} onClose={() => setAdding(false)} />}
      <ul className="prop-editor__option-list" ref={list}>
        {options.map((o) => mobile ? (
          <li key={o.id} className="prop-editor__option">
            <span className={`option-swatch pill--${o.color}`} />
            <span className="prop-editor__option-name">{o.name}</span>
            <OptionActions def={def} option={o} onSave={onSave} reorder />
          </li>
        ) : (
          <li key={o.id} className={`prop-editor__option${dragged === o.id ? " dragging" : ""}`}>
            <button
              type="button"
              className="prop-editor__drag"
              aria-label="Drag to reorder"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragged(o.id);
              }}
              onPointerUp={drop}
              onPointerCancel={() => setDragged(null)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const config = moveOption(def, o.id, e.key === "ArrowUp" ? -1 : 1);
                if (config !== null) onSave(config);
              }}
            >
              <IconDrag />
            </button>
            <Pill option={o} />
            <OptionActions def={def} option={o} onSave={onSave} />
          </li>
        ))}
      </ul>
      {mobile &&
        (adding ? (
          <NewOption onAdd={add} onClose={() => setAdding(false)} />
        ) : (
          <button type="button" className="prop-editor__add-option" onClick={() => setAdding(true)}>
            <IconPlus size={20} /> Add option
          </button>
        ))}
    </div>
  );
}
