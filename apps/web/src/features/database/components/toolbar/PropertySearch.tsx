import type { PropertyDefParsed } from "@tn/core/contracts";
import { type KeyboardEvent, useRef, useState } from "react";
import { Menu, MenuItem, PropIcon } from "../../../../common/ui/index.ts";
import "./Rules.css";

export interface PropertySearchProps {
  /** Accessible name and placeholder of the search box. */
  label: string;
  defs: readonly PropertyDefParsed[];
  onPick: (def: PropertyDefParsed) => void;
  /** Draw each property's type icon. */
  icons?: boolean;
  /** Return key of the touch keyboard. */
  enterKeyHint?: "search" | "done";
}

/** A searchable property menu: Enter picks the top match, arrows move into and through the list. */
export function PropertySearch({ label, defs, onPick, icons = false, enterKeyHint }: PropertySearchProps) {
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const matches = defs.filter((d) => d.name.toLowerCase().includes(needle));
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (matches[0] !== undefined) onPick(matches[0]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    }
  };
  return (
    <div ref={list}>
      <input className="filter-search" aria-label={label} placeholder={label} enterKeyHint={enterKeyHint} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
      {matches.length === 0 ? (
        <div className="menu-empty">No results</div>
      ) : (
        <Menu className="menu-scroll">
          {matches.map((d) => (
            <MenuItem key={d.id} onSelect={() => onPick(d)}>
              {icons && <PropIcon type={d.type} size={14} />}
              {d.name}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}
