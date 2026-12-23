import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { View, ViewId } from "@tn/core/contracts";
import { Menu, MenuSeparator, Popover, useAnchor } from "../../../../common/ui/index.ts";
import { databaseActions } from "../../store.ts";
import { afterViewIdForIndex } from "../../viewMove.ts";
import { AddViewMenu } from "./AddViewMenu.tsx";
import { DeleteViewDialog } from "./DeleteViewDialog.tsx";
import { MoreViewRow } from "./MoreViewRow.tsx";
import { ViewSettingsMenu } from "./ViewSettingsMenu.tsx";
import { ViewTabMenu } from "./ViewTabMenu.tsx";

const SEARCH_OVER = 8;

export interface MoreViewsMenuProps {
  views: readonly View[];
  activeId: ViewId;
  hiddenCount: number;
  onSelectView: (id: ViewId) => void;
}

/** "N more…": every view of the database, the current one checked, with a search box once the list is long. */
export function MoreViewsMenu({ views, activeId, hiddenCount, onSelectView }: MoreViewsMenuProps) {
  const menu = useAnchor();
  const [query, setQuery] = useState("");
  const [actions, setActions] = useState<{ view: View; anchor: HTMLElement } | null>(null);
  const [deleting, setDeleting] = useState<View | null>(null);
  const [renamingId, setRenamingId] = useState<ViewId | null>(null);
  const [editing, setEditing] = useState<{ view: View; anchor: HTMLElement } | null>(null);
  const active = views.find((v) => v.config.id === activeId);
  const otherThan = (view: View) => (view.config.id === activeId ? views.find((v) => v.config.id !== activeId)?.config.id : undefined);
  const found = views.filter((v) => v.config.name.toLowerCase().includes(query.trim().toLowerCase()));
  const canReorder = query.trim() === "" && views.length > 1 && renamingId === null;
  const moveTo = (from: number, to: number) => {
    const v = views[from];
    if (v === undefined) return;
    const afterViewId = afterViewIdForIndex(views, from, to);
    if (afterViewId !== undefined) void databaseActions.moveView(v.config.id, afterViewId);
  };
  const close = () => {
    setQuery("");
    setActions(null);
    setRenamingId(null);
    menu.close();
  };
  const select = (id: ViewId) => {
    close();
    onSelectView(id);
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const [first] = found;
      if (first !== undefined) select(first.config.id);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      e.currentTarget.closest(".popover")?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    }
  };
  return (
    <>
      <button type="button" className="view-tab more-tab" onClick={menu.toggle}>
        {hiddenCount} more…
      </button>
      {menu.isOpen && (
        <Popover anchor={menu.anchor} onClose={close} width={240} className="view-more">
          {views.length > SEARCH_OVER && (
            <input className="view-more-search" autoFocus aria-label="Search views" placeholder="Search views…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey} />
          )}
          <Menu className="menu-scroll">
            {found.map((v, index) => v.config.id === renamingId ? (
              <RenameRow key={v.config.id} view={v} onDone={() => setRenamingId(null)} />
            ) : (
              <MoreViewRow
                key={v.config.id}
                view={v}
                current={v.config.id === activeId}
                expanded={actions?.view.config.id === v.config.id}
                reorder={canReorder ? { index, onMove: (to) => moveTo(index, to) } : undefined}
                onSelect={() => select(v.config.id)}
                onActions={(anchor) => setActions({ view: v, anchor })}
              />
            ))}
            {found.length === 0 && <div className="menu-empty">No views match</div>}
          </Menu>
          {active !== undefined && (
            <>
              <MenuSeparator />
              <AddViewMenu
                collectionId={active.collectionId}
                hostPageId={active.hostPageId}
                onSelectView={select}
                row
              />
            </>
          )}
        </Popover>
      )}
      {menu.isOpen && actions !== null && (
        <ViewTabMenu
          view={actions.view}
          canDelete={views.length > 1}
          fallbackViewId={otherThan(actions.view)}
          anchor={actions.anchor}
          point={null}
          onStartRename={() => setRenamingId(actions.view.config.id)}
          onEdit={() => {
            const { anchor } = menu;
            close();
            if (anchor !== null) setEditing({ view: actions.view, anchor });
            onSelectView(actions.view.config.id);
          }}
          onSelectView={select}
          onRequestDelete={() => {
            setDeleting(actions.view);
            close();
          }}
          onClose={() => setActions(null)}
        />
      )}
      {deleting !== null && <DeleteViewDialog view={deleting} fallbackViewId={otherThan(deleting)} onSelectView={onSelectView} onClose={() => setDeleting(null)} />}
      {editing !== null && (
        <ViewSettingsMenu
          anchor={editing.anchor}
          onClose={() => setEditing(null)}
          dbRef={{ collectionId: editing.view.collectionId, viewId: editing.view.config.id }}
          align="start"
        />
      )}
    </>
  );
}

/** The row while its view is renamed. Escape cancels; anything that unmounts the row saves, because a click outside the popover removes the field without a blur. */
function RenameRow({ view, onDone }: { view: View; onDone: () => void }) {
  const initial = useRef(view.config);
  const draft = useRef(view.config.name);
  const cancelled = useRef(false);
  useEffect(
    () => () => {
      const { id, name: before } = initial.current;
      const name = draft.current.trim();
      if (!cancelled.current && name !== "" && name !== before) databaseActions.updateView(id, (c) => ({ ...c, name }));
    },
    [],
  );
  return (
    <div className="view-more-row">
      <input
        type="text"
        className="view-more-search"
        aria-label="Rename view"
        maxLength={100}
        autoFocus
        defaultValue={view.config.name}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => (draft.current = e.target.value)}
        onBlur={onDone}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          // Neither closes the menu under the field.
          e.preventDefault();
          e.stopPropagation();
          cancelled.current = e.key === "Escape";
          onDone();
        }}
      />
    </div>
  );
}
