import { useEffect, useRef, useState } from "react";
import { useIsMobile } from "../../../../common/layout/useIsMobile.ts";
import { IconClose, IconSearch } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";

/** The search icon, which expands into an input while it has the focus; the accent icon marks a live query. */
export function SearchToggle({ viewId }: { viewId: DbRef["viewId"] }) {
  const search = useDatabase((s) => s.local[viewId]?.search ?? "");
  const [open, setOpen] = useState(false);
  const mobile = useIsMobile();
  const trigger = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    trigger.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    databaseActions.setSearch(viewId, "");
  };
  if (!open) {
    return (
      <button ref={trigger} type="button" className={`icon-btn ${search !== "" ? "accent" : ""}`} title="Search" aria-label="Search" onClick={() => setOpen(true)}>
        <IconSearch />
      </button>
    );
  }
  return (
    <span className="search-anchor" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button type="button" className="icon-btn accent" title="Search" aria-label="Search" aria-expanded onMouseDown={(e) => e.preventDefault()} onClick={close}>
        <IconSearch />
      </button>
      <span className="search-box">
        <input
          autoFocus
          aria-label="Search this view"
          // The phone box is too narrow for the long wording.
          placeholder={mobile ? "Search..." : "Type to search..."}
          value={search}
          onChange={(e) => databaseActions.setSearch(viewId, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            // The first press clears a query, the next one collapses the box.
            if (search !== "") return databaseActions.setSearch(viewId, "");
            refocus.current = true;
            close();
          }}
        />
        {search !== "" && (
          <button type="button" className="icon-btn tiny" onMouseDown={(e) => e.preventDefault()} onClick={() => databaseActions.setSearch(viewId, "")} aria-label="Clear search">
            <IconClose size={10} />
          </button>
        )}
      </span>
    </span>
  );
}
