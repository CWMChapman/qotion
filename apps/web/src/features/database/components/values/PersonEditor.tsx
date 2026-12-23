import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { MAX_PEOPLE_PER_VALUE, type UserId } from "@tn/core/contracts";
import { peopleOf } from "@tn/core/domain";
import { IconClose, Popover } from "../../../../common/ui/index.ts";
import { NeedsConnection } from "../../../../common/ui/NeedsConnection.tsx";
import { useAccountStore } from "../../../account/index.ts";
import { loadMembers, memberNames, memberScope, membersVersion, subscribeMembers } from "../../../people/index.ts";
import { onListKey } from "./listKeys.ts";
import { PersonChip } from "./PersonChip.tsx";
import "./OptionMenu.css";

export interface PersonEditorProps {
  value: unknown;
  anchor: HTMLElement | null;
  /** Called at once with the new list on every pick or removal. */
  onChange: (next: UserId[]) => void;
  onClose: () => void;
}

/** The workspace members and whether they could not be fetched. A cached list serves offline. */
function useMembers(): { names: ReadonlyMap<UserId, string>; failed: boolean } {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const scope = useMemo(() => memberScope({ current, workspace }), [current, workspace]);
  const [failed, setFailed] = useState(false);
  useSyncExternalStore(subscribeMembers, membersVersion);
  useEffect(() => {
    // Refetched on every opening, so someone who joined since is offered.
    if (scope !== null) void loadMembers(scope, true).catch(() => setFailed(true));
  }, [scope]);
  return { names: scope === null ? new Map<UserId, string>() : memberNames(scope), failed };
}

export function PersonEditor({ value, anchor, onChange, onClose }: PersonEditorProps) {
  const { names, failed } = useMembers();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const chosen = peopleOf(value);
  const wanted = query.trim().toLowerCase();
  const matches = [...names].filter(([, name]) => name.toLowerCase().includes(wanted));
  const toggle = (id: UserId) => {
    if (chosen.includes(id)) onChange(chosen.filter((x) => x !== id));
    else if (chosen.length < MAX_PEOPLE_PER_VALUE) onChange([...chosen, id]);
    setQuery("");
    setActive(0);
  };
  const items = matches.map(([id]) => () => toggle(id));
  const highlighted = Math.min(active, items.length - 1);
  return (
    <Popover anchor={anchor} onClose={onClose} width={280} className="option-menu person-editor">
      <div className="option-search">
        {chosen.map((id) => (
          <span key={id} className="person-editor__chosen">
            <PersonChip userId={id} />
            <button type="button" className="person-editor__remove" aria-label={`Remove ${names.get(id) ?? "Unknown user"}`} onClick={() => toggle(id)}>
              <IconClose size={12} />
            </button>
          </span>
        ))}
        <input
          autoFocus
          aria-label="Search for a person"
          maxLength={100}
          placeholder={chosen.length > 0 ? "" : "Search for a person..."}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            // Backspace in an empty search takes off the last chosen person (Notion).
            const last = chosen.at(-1);
            if (e.key === "Backspace" && query === "" && !e.nativeEvent.isComposing && last !== undefined) toggle(last);
            else onListKey(e, { items, highlighted, setActive });
          }}
        />
      </div>
      <div className="menu-scroll">
        <div className="menu-heading">Select as many as you like</div>
        {matches.map(([id], index) => (
          <button key={id} type="button" className={`menu-item${index === highlighted ? " active" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => toggle(id)}>
            <PersonChip userId={id} />
            {chosen.includes(id) && <span className="menu-check">✓</span>}
          </button>
        ))}
        {names.size === 0 && failed && <NeedsConnection title="People need a connection" hint="Open this once while online to pick people offline." />}
        {names.size > 0 && matches.length === 0 && <div className="menu-empty">No people match</div>}
      </div>
    </Popover>
  );
}
