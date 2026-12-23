import { MAX_RELATED, type PropertyDefParsed, type RelatedRef, type RowId } from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";
import { useEffect, useState, useSyncExternalStore } from "react";
import { IconClose, Popover } from "../../../../common/ui/index.ts";
import { NeedsConnection } from "../../../../common/ui/NeedsConnection.tsx";
import { relatedRef, relatedVersion, subscribeRelated } from "../../relatedRefs.ts";
import { fetchRowRefs, isNoAccess } from "../../relationApi.ts";
import { onListKey } from "./listKeys.ts";
import { noAccessText, RelatedTitle } from "./RelationView.tsx";
import "./OptionMenu.css";
import "./Relation.css";

const SEARCH_DELAY_MS = 200;

export interface RelationEditorProps {
  def: Extract<PropertyDefParsed, { type: "relation" }>;
  value: unknown;
  anchor: HTMLElement | null;
  /** Called at once with the whole new list, pages this user cannot see included. */
  onChange: (next: RowId[]) => void;
  onClose: () => void;
}

type Search = { found: RelatedRef[] | null; failed: "offline" | "no_access" | null };

function useSearch(target: RelationEditorProps["def"]["config"]["targetCollectionId"], query: string): Search {
  const [state, setState] = useState<Search>({ found: null, failed: null });
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(
      () => {
        fetchRowRefs(target, query.trim()).then(
          (found) => !stale && setState({ found, failed: null }),
          (error: unknown) => !stale && setState({ found: null, failed: isNoAccess(error) ? "no_access" : "offline" }),
        );
      },
      query === "" ? 0 : SEARCH_DELAY_MS,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [target, query]);
  return state;
}

/** The linked pages, each removable. One this user cannot see is counted and stays. */
function Linked({ ids, onRemove }: { ids: readonly RowId[]; onRemove: (id: RowId) => void }) {
  const known = ids.flatMap((id) => relatedRef(id) ?? []);
  const hidden = ids.length - known.length;
  return (
    <div className="relation-editor__linked">
      {known.map((item) => (
        <div key={item.id} className="menu-item">
          <span className="relation-item">
            <RelatedTitle item={item} />
          </span>
          <button type="button" className="person-editor__remove" aria-label={`Remove ${item.title || "Untitled"}`} onClick={() => onRemove(item.id)}>
            <IconClose size={12} />
          </button>
        </div>
      ))}
      {hidden > 0 && <div className="menu-empty">{noAccessText(hidden)}</div>}
    </div>
  );
}

export function RelationEditor({ def, value, anchor, onChange, onClose }: RelationEditorProps) {
  useSyncExternalStore(subscribeRelated, relatedVersion);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const { found, failed } = useSearch(def.config.targetCollectionId, query);
  const chosen = relatedOf(value);
  const matches = (found ?? []).filter((r) => !chosen.includes(r.id));
  const one = def.config.limit === "one";
  const remove = (id: RowId) => onChange(chosen.filter((x) => x !== id));
  const link = (id: RowId) => {
    if (one) onChange([id]);
    else if (chosen.length < MAX_RELATED) onChange([...chosen, id]);
    setActive(0);
  };
  const items = matches.map((r) => () => link(r.id));
  const highlighted = Math.min(active, items.length - 1);
  return (
    <Popover anchor={anchor} onClose={onClose} width={320} className="option-menu relation-editor">
      <div className="option-search">
        <input
          autoFocus
          aria-label="Search for a page"
          maxLength={200}
          placeholder={one ? "Link a page..." : "Link or search for a page..."}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => onListKey(e, { items, highlighted, setActive })}
        />
      </div>
      <div className="menu-scroll">
        {chosen.length > 0 && <Linked ids={chosen} onRemove={remove} />}
        {matches.length > 0 && <div className="menu-heading">{one ? "Select a page" : "Select pages"}</div>}
        {matches.map((item, index) => (
          <button key={item.id} type="button" className={`menu-item${index === highlighted ? " active" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => link(item.id)}>
            <span className="relation-item">
              <RelatedTitle item={item} />
            </span>
          </button>
        ))}
        {failed === "offline" && <NeedsConnection title="Search needs a connection" hint="Pages already linked stay listed." />}
        {failed === "no_access" && <div className="menu-empty">You can't access the linked database</div>}
        {found !== null && matches.length === 0 && <div className="menu-empty">No pages to link</div>}
      </div>
    </Popover>
  );
}
