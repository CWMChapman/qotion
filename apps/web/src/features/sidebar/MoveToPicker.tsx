import { useId, useMemo, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import type { PageId, TeamId } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { IconChevronLeft, IconPage, Sheet } from "../../common/ui/index.ts";
import { SheetStackContext } from "../../common/ui/SheetStack.tsx";
import { descendantsOf } from "./drag.ts";
import { sidebarActions } from "./store.ts";
import type { MoveTarget } from "./types.ts";
import { useSidebar } from "./useStore.ts";
import "./PageMenu.css";
import "./MoveToPickerMobile.css";

interface MoveToPickerProps {
  pageId: PageId;
  onBack: () => void;
  onClose: () => void;
}

interface FlatOption {
  key: string;
  label: string;
  indent: number;
  isTeam: boolean;
  /** Team and ancestors; the second line on a phone. */
  path: string;
  target: MoveTarget;
}

function useMoveOptions(pageId: PageId, query: string): FlatOption[] {
  const teams = useSidebar((s) => s.teams);
  const pages = useSidebar((s) => s.pages);
  const children = useSidebar((s) => s.children);
  const databaseIds = useSidebar((s) => s.databaseIds);
  const inlineDatabaseIds = useSidebar((s) => s.inlineDatabaseIds);

  return useMemo<FlatOption[]>(() => {
    const excluded = descendantsOf(pageId, children);
    const out: FlatOption[] = [];
    const visit = (teamId: TeamId, parentPageId: PageId, { indent, path }: { indent: number; path: string }) => {
      const p = pages[parentPageId];
      // A page cannot be moved into a database: it would not become a row (TRASH-03).
      const isDatabase = databaseIds?.[parentPageId] === true || inlineDatabaseIds?.[parentPageId] === true;
      if (p === undefined || excluded.has(parentPageId) || isDatabase) return;
      const kids = children[`page:${parentPageId}`] ?? [];
      out.push({
        key: parentPageId,
        label: p.title === "" ? "Untitled" : p.title,
        indent,
        isTeam: false,
        path,
        target: { teamId, parentPageId, afterId: kids.at(-1) ?? null },
      });
      for (const kid of kids) visit(teamId, kid, { indent: indent + 1, path: `${path} / ${p.title === "" ? "Untitled" : p.title}` });
    };
    for (const team of teams) {
      const rootKids = children[`team:${team.id}`] ?? [];
      out.push({
        key: `team:${team.id}`,
        label: team.name,
        indent: 0,
        isTeam: true,
        path: team.kind === "personal" && team.name !== "Private" ? "Private" : "",
        target: { teamId: team.id, parentPageId: null, afterId: rootKids.at(-1) ?? null },
      });
      for (const kid of rootKids) visit(team.id, kid, { indent: 1, path: team.name });
    }
    const q = query.trim().toLowerCase();
    return q === "" ? out : out.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [pageId, teams, pages, children, databaseIds, inlineDatabaseIds, query]);
}

/** The option key of the page's present parent; "moving" there would only reorder it. */
function useCurrentParentKey(pageId: PageId): string | null {
  return useSidebar((s) => {
    const page = s.pages[pageId];
    if (page === undefined) return null;
    if (page.parentType === "team") return `team:${page.teamId}`;
    return page.parentPageId;
  });
}

/** The next option after `from` (wrapping) that is not the current parent, or -1. */
function nextEnabled(
  options: FlatOption[],
  { from, step, currentKey }: { from: number; step: 1 | -1; currentKey: string | null },
): number {
  const count = options.length;
  for (let i = 1; i <= count; i++) {
    const index = (((from + step * i) % count) + count) % count;
    if (options[index]?.key !== currentKey) return index;
  }
  return -1;
}

interface OptionRowProps {
  id: string;
  option: FlatOption;
  active: boolean;
  current: boolean;
  onPick: () => void;
}

function OptionRow({ id, option, active, current, onPick }: OptionRowProps): ReactElement {
  return (
    <button
      id={id}
      type="button"
      role="menuitem"
      className={active ? "menu-item sb-move-item menu-item--active" : "menu-item sb-move-item"}
      aria-selected={active}
      aria-disabled={current || undefined}
      style={{ paddingLeft: `${10 + option.indent * 12}px` }}
      onClick={onPick}
    >
      {!option.isTeam && <IconPage size={14} />}
      <span className="sb-text">{option.label}</span>
      <span className="sb-move-path" aria-hidden>
        {option.path}
      </span>
      {current && (
        <span className="sb-menu-hint" aria-hidden>
          Current
        </span>
      )}
    </button>
  );
}

/** Submenu listing teamspaces and non-descendant pages for `Move to…`; arrows and Enter work from the filter. */
export function MoveToPicker({ pageId, onBack, onClose }: MoveToPickerProps): ReactElement {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const options = useMoveOptions(pageId, query);
  const currentKey = useCurrentParentKey(pageId);
  const mobile = useIsMobile();
  const clamped = Math.min(activeIndex, options.length - 1);
  // Never rest on the disabled current parent: Enter there would do nothing.
  const active = options[clamped]?.key === currentKey ? nextEnabled(options, { from: clamped, step: 1, currentKey }) : clamped;

  const pick = (option: FlatOption | undefined): void => {
    if (option === undefined || option.key === currentKey) return;
    void sidebarActions.move(pageId, option.target);
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // Enter and Escape that end an IME composition must neither move the page nor close the menu.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      pick(options[active]);
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0 || active < 0) return;
    event.preventDefault();
    const next = nextEnabled(options, { from: active, step, currentKey });
    setActiveIndex(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: "nearest" });
  };

  const picker = (
    <div className="sb-move-picker" role="menu" aria-label="Move to">
      {!mobile && (
        <div className="sb-move-header">
          <button type="button" className="sb-move-back" aria-label="Back" onClick={onBack}>
            <IconChevronLeft size={14} />
          </button>
          <span className="sb-move-title">Move to</span>
        </div>
      )}
      <input
        type="search"
        className="sb-move-filter"
        placeholder="Move page to…"
        aria-label="Filter destinations"
        aria-activedescendant={active < 0 ? undefined : `${listId}-${active}`}
        value={query}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setActiveIndex(0);
        }}
        onKeyDown={onKeyDown}
        enterKeyHint="search"
        autoFocus={!mobile}
      />
      <div className="menu-scroll">
        {options.length === 0 ? (
          <div className="menu-empty">No matching destinations</div>
        ) : (
          options.map((option, index) => (
            <OptionRow
              key={option.key}
              id={`${listId}-${index}`}
              option={option}
              active={index === active}
              current={option.key === currentKey}
              onPick={() => pick(option)}
            />
          ))
        )}
      </div>
    </div>
  );
  if (!mobile) return picker;

  const cancel = (
    <button type="button" className="sheet__button sb-move-cancel" onClick={onClose}>
      Cancel
    </button>
  );
  // Its own full-screen sheet over the row's menu, not a panel pushed into it.
  return (
    <SheetStackContext.Provider value={null}>
      <Sheet open variant="full" title="Move to" start={cancel} onClose={onClose}>
        {picker}
      </Sheet>
    </SheetStackContext.Provider>
  );
}
