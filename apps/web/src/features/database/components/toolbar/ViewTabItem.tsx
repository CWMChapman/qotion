import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { View } from "@tn/core/contracts";
import { type AnchorPoint, IconMore, ViewIcon } from "../../../../common/ui/index.ts";

export interface ViewTabItemProps {
  view: View;
  state: {
    isActive: boolean;
    renaming: boolean;
    /** Whether this tab's actions menu is open, which keeps its "…" trigger showing. */
    menuOpen: boolean;
  };
  drag?: {
    offset: number;
    dragging: boolean;
    onPointerDown: (e: PointerEvent<HTMLElement>) => void;
    consumeDrag: () => boolean;
    onNudge: (by: -1 | 1) => void;
  };
  onRename: (name: string | null) => void;
  onSelect: () => void;
  onOpenMenu: (anchor: HTMLElement, point: AnchorPoint | null) => void;
}

/** After a menu or dialog has closed: focus `pick()`, unless something else has taken the focus meanwhile. */
function restoreFocus(pick: () => HTMLElement | null): void {
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) pick()?.focus();
  });
}

const selectedTabActions = () => document.querySelector<HTMLElement>(".view-tab-wrap .view-tab-more") ?? document.querySelector<HTMLElement>(".view-tab-wrap [role=tab][aria-selected=true]");

/** Keeps the focus off <body> after this tab's rename, menu or delete dialog. */
function useTabFocus(renaming: boolean, menuOpen: boolean) {
  const tab = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const renamedByKey = useRef(false);
  const hadMenu = useRef(false);
  useEffect(() => {
    if (renaming || !renamedByKey.current) return;
    renamedByKey.current = false;
    tab.current?.focus();
  }, [renaming]);
  useEffect(() => {
    if (menuOpen) hadMenu.current = true;
    else if (hadMenu.current) {
      hadMenu.current = false;
      restoreFocus(() => more.current ?? tab.current);
    }
  }, [menuOpen]);
  // Deleting the view removes this tab while its menu is still open.
  useEffect(
    () => () => {
      if (hadMenu.current) restoreFocus(selectedTabActions);
    },
    [],
  );
  const markKeyRename = () => {
    renamedByKey.current = true;
  };
  return { tabRef: tab, moreRef: more, markKeyRename };
}

/** One view tab; while renaming it is an input with the whole name selected. */
export function ViewTabItem({ view, state, drag, onRename, onSelect, onOpenMenu }: ViewTabItemProps) {
  const { isActive, renaming, menuOpen } = state;
  const { tabRef, moreRef, markKeyRename } = useTabFocus(renaming, menuOpen);
  if (renaming) {
    return (
      <span className="view-tab active">
        <ViewIcon type={view.config.type} size={14} />
        <RenameInput
          name={view.config.name}
          onDone={onRename}
          onKey={markKeyRename}
        />
      </span>
    );
  }
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    e.stopPropagation();
    drag?.onNudge(e.key === "ArrowLeft" ? -1 : 1);
    requestAnimationFrame(() => {
      const el = tabRef.current;
      if (el?.isConnected === true && document.activeElement !== el) el.focus();
    });
  };
  const offset = drag?.offset ?? 0;
  const activeClass = isActive ? " active" : "";
  const dragClass = drag?.dragging === true ? " dragging" : "";
  return (
    <span className={`view-tab-wrap${activeClass}${dragClass}`} style={offset === 0 ? undefined : { transform: `translateX(${offset}px)` }}>
      <button
        ref={tabRef}
        type="button"
        role="tab"
        aria-selected={isActive}
        className={`view-tab ${isActive ? "active" : ""}`}
        onPointerDown={drag?.onPointerDown}
        onClick={() => {
          if (drag?.consumeDrag() !== true) onSelect();
        }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault();
          onOpenMenu(e.currentTarget, { x: e.clientX, y: e.clientY });
        }}
      >
        <ViewIcon type={view.config.type} size={14} />
        <span>{view.config.name}</span>
      </button>
      {isActive && (
        <button
          ref={moreRef}
          type="button"
          className="icon-btn view-tab-more"
          aria-label="View actions"
          title="View actions"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            onOpenMenu(e.currentTarget, null);
          }}
        >
          <IconMore size={14} />
        </button>
      )}
    </span>
  );
}

/** `onDone` gets the typed name, or null when the rename was cancelled. */
function RenameInput({ name, onDone, onKey }: { name: string; onDone: (name: string | null) => void; onKey: () => void }) {
  const [draft, setDraft] = useState(name);
  return (
    <input
      type="text"
      className="view-tab-rename"
      aria-label="Rename view"
      autoFocus
      value={draft}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onDone(draft)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault();
        onKey();
        onDone(e.key === "Enter" ? draft : null);
      }}
    />
  );
}
