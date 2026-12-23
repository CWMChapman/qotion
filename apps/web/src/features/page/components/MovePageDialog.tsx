import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent, ReactElement, RefObject } from "react";
import type { PageId, PageTree, SearchHit } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { IconPage, IconSearch, IconTeamspace, Sheet } from "../../../common/ui/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import type { MoveTarget } from "../actions.ts";
import { moveEntries, rowEntries, type MoveEntry } from "../moveTargets.ts";
import { pageActions } from "../store.ts";
import "./MovePageDialog.css";

export interface MovePageDialogProps {
  pageId: PageId;
  /** `title`: the chosen page's name (the teamspace's for a team). */
  onSelect: (target: MoveTarget, title: string) => void;
  /** "blocks": the picker for blocks of `pageId`, listing other pages only. */
  mode?: "page" | "blocks";
  /** Finds row pages by title, for "blocks" mode: the tree has none. */
  searchRows?: ((query: string) => Promise<readonly SearchHit[]>) | undefined;
  onClose: () => void;
  /** Takes focus on close when what had it before is gone (the menu item that opened this). */
  fallbackFocus?: RefObject<HTMLElement | null>;
}

function IconPrivate(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

const nameOf = (entry: MoveEntry): string => (entry.kind === "team" ? entry.team.name : entry.title);

const keyOf = (entry: MoveEntry): string => (entry.kind === "team" ? entry.team.id : entry.kind === "row" ? entry.id : entry.page.id);

function targetOf(entry: MoveEntry): MoveTarget {
  if (entry.kind === "row") return { teamId: entry.teamId, parentPageId: entry.id, afterId: null };
  return entry.kind === "team"
    ? { teamId: entry.team.id, parentPageId: null, afterId: null }
    : { teamId: entry.page.teamId, parentPageId: entry.page.id, afterId: null };
}

interface MoveOptionProps {
  entry: MoveEntry;
  id: string;
  selected: boolean;
  onHover: () => void;
  onSelect: MovePageDialogProps["onSelect"];
}

function MoveOption({ entry, id, selected, onHover, onSelect }: MoveOptionProps): ReactElement {
  const pathId = useId();
  const common = {
    id,
    type: "button",
    role: "option",
    tabIndex: -1,
    "aria-selected": selected,
    className: "move-dialog__item",
    onMouseMove: onHover,
    onClick: () => onSelect(targetOf(entry), nameOf(entry)),
  } as const;
  if (entry.kind === "team") {
    const { team } = entry;
    return (
      <button {...common}>
        {team.kind === "personal" ? <IconPrivate /> : <IconTeamspace size={16} />}
        <span>{team.name}</span>
        {/* The name is the label; the hint only marks the private section when its name does not. */}
        {team.kind === "personal" && team.name !== "Private" && <span className="move-dialog__hint">Private</span>}
      </button>
    );
  }
  const { title, path } = entry;
  const icon = entry.kind === "page" ? entry.page.icon : null;
  const depth = entry.kind === "page" ? entry.depth : 1;
  return (
    <button {...common} aria-label={title} aria-describedby={pathId} style={{ paddingLeft: 10 + depth * 16 }}>
      {icon !== null ? <span className="move-dialog__icon">{icon}</span> : <IconPage size={16} />}
      <span className="move-dialog__name">{title}</span>
      <span className="move-dialog__hint" id={pathId}>
        {path}
      </span>
    </button>
  );
}

/** Focuses the search field (not on a phone) and, on close, gives focus back to where it was. */
function useDialogFocus(
  input: RefObject<HTMLInputElement | null>,
  { autoFocus, fallback }: { autoFocus: boolean; fallback?: RefObject<HTMLElement | null> },
): void {
  // Read during the first render, while the opener is still in the document.
  const [before] = useState(() => document.activeElement);
  useEffect(() => {
    // The menu that opened the dialog is on its way out; it is no place to return to.
    const returnTo = before instanceof HTMLElement && before !== document.body && before.closest(".popover") === null ? before : null;
    if (autoFocus) input.current?.focus();
    const opener = fallback?.current;
    return () => {
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        (returnTo?.isConnected === true ? returnTo : opener)?.focus();
      });
    };
  }, [before, input, autoFocus, fallback]);
}

function useDestinations(pageId: PageId, query: string, mode: "page" | "blocks"): { loading: boolean; entries: MoveEntry[] } {
  const [tree, setTree] = useState<PageTree | null>(null);
  const [loading, setLoading] = useState(true);
  const databaseIds = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().databaseIds);
  const inlineIds = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().inlineDatabaseIds);
  const live = useSyncExternalStore(sidebarStore.subscribe, () => {
    const { loaded, pages } = sidebarStore.getState();
    return loaded ? pages : null;
  });

  useEffect(() => {
    let cancelled = false;
    void pageActions.listMoveTargets().then((res) => {
      if (cancelled) return;
      setTree(res);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const entries = useMemo(
    () => (tree === null ? [] : moveEntries(tree, { movingId: pageId, databaseIds: { ...databaseIds, ...inlineIds }, query, live, mode })),
    [tree, pageId, databaseIds, inlineIds, query, live, mode],
  );
  return { loading, entries };
}

/** The row pages whose title matches the typed query. */
function useRowDestinations(pageId: PageId, query: string, search: MovePageDialogProps["searchRows"]): MoveEntry[] {
  const [found, setFound] = useState<{ query: string; hits: readonly SearchHit[] }>({ query: "", hits: [] });
  const q = query.trim();
  useEffect(() => {
    if (search === undefined || q === "") return undefined;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      // Without an answer the list is just the tree's pages.
      void search(q).then((hits) => (cancelled ? undefined : setFound({ query: q, hits })), () => undefined);
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [q, search]);
  return useMemo(() => (q !== "" && found.query === q ? rowEntries(found.hits, pageId) : []), [q, found, pageId]);
}

/** Modal picker of teams and pages (tree order) for "Move to…". */
export function MovePageDialog({ pageId, onSelect, onClose, fallbackFocus, mode = "page", searchRows }: MovePageDialogProps): ReactElement {
  const titleId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const { loading, entries: treeEntries } = useDestinations(pageId, query, mode);
  const rows = useRowDestinations(pageId, query, searchRows);
  const entries = useMemo(() => [...treeEntries, ...rows], [treeEntries, rows]);
  const index = Math.min(active, entries.length - 1);
  const current = entries[index];
  const activeId = current === undefined ? undefined : `${listId}-${keyOf(current)}`;
  const mobile = useIsMobile();
  useDialogFocus(inputRef, { autoFocus: !mobile, fallback: fallbackFocus });

  // Hovering must not scroll: it would move the list under the pointer.
  const byPointer = useRef(false);
  useEffect(() => {
    if (activeId !== undefined && !byPointer.current) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      // The search field is the only tab stop; the arrows walk the list.
      e.preventDefault();
      inputRef.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      byPointer.current = false;
      setActive(Math.max(0, Math.min(entries.length - 1, index + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (current !== undefined) onSelect(targetOf(current), nameOf(current));
    }
  };

  const body = (
    <>
      <div className="move-dialog__search">
        <IconSearch size={15} />
        <input
          ref={inputRef}
          type="text"
          enterKeyHint="search"
          placeholder={mode === "blocks" ? "Search pages…" : "Search pages or teams…"}
          aria-label="Search destination"
          aria-controls={listId}
          aria-activedescendant={activeId}
          value={query}
          onChange={(e) => {
            byPointer.current = false;
            setQuery(e.target.value);
            setActive(0);
          }}
        />
      </div>
      <div className="move-dialog__list" id={listId} role="listbox" aria-label="Move destinations">
        {loading ? (
          <p className="move-dialog__empty">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="move-dialog__empty">No matching destinations</p>
        ) : (
          entries.map((entry, i) => (
            <MoveOption
              key={keyOf(entry)}
              id={`${listId}-${keyOf(entry)}`}
              entry={entry}
              selected={i === index}
              onHover={() => {
                byPointer.current = true;
                setActive(i);
              }}
              onSelect={onSelect}
            />
          ))
        )}
      </div>
    </>
  );

  if (mobile) {
    const cancel = (
      <button type="button" className="sheet__button move-dialog__cancel" onClick={onClose}>
        Cancel
      </button>
    );
    return (
      <Sheet open variant="full" title="Move to" start={cancel} onClose={onClose}>
        <div className="move-dialog--sheet" onKeyDown={onKeyDown}>
          {body}
        </div>
      </Sheet>
    );
  }

  return (
    <div
      className="move-dialog__backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* tabIndex: a press on the title or an empty spot keeps the keys inside the dialog. */}
      <div className="move-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 className="move-dialog__title" id={titleId}>
          {mode === "blocks" ? "Move to" : "Move page to"}
        </h2>
        {body}
      </div>
    </div>
  );
}
