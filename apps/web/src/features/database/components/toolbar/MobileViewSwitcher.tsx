import { useEffect, useRef, useState } from "react";
import type { View, ViewId } from "@tn/core/contracts";
import { CheckMark, IconChevronDown, IconMore, Popover, ReorderHandle, ViewIcon, useAnchor } from "../../../../common/ui/index.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { afterViewIdForIndex } from "../../viewMove.ts";
import { AddViewMenu } from "./AddViewMenu.tsx";
import { DeleteViewDialog } from "./DeleteViewDialog.tsx";
import { ViewSettingsMenu } from "./ViewSettingsMenu.tsx";
import { ViewTabMenu } from "./ViewTabMenu.tsx";
import type { ViewTabsProps } from "./viewTabsProps.ts";
import "./ToolbarMobile.css";

interface RowTarget {
  viewId: ViewId;
  anchor: HTMLElement;
}

/** The mobile view switcher: a pill with the active view, which opens the list of every view. */
export function MobileViewSwitcher({ dbRef, onSelectView }: ViewTabsProps) {
  const views = useDatabase((s) => databaseSelectors.siblings(s, dbRef.viewId));
  const active = views.find((v) => v.config.id === dbRef.viewId);
  const list = useAnchor();
  const [deleting, setDeleting] = useState<View | null>(null);
  if (active === undefined) return null;
  const otherThan = (view: View) => (view.config.id === active.config.id ? views.find((v) => v.config.id !== view.config.id)?.config.id : undefined);

  return (
    <div className="view-tabs-fit">
      <button type="button" className="view-pill" aria-haspopup="dialog" aria-expanded={list.isOpen} onClick={list.toggle}>
        <ViewIcon type={active.config.type} size={16} />
        <span className="view-pill-name">{active.config.name}</span>
        <IconChevronDown size={10} />
      </button>
      {list.isOpen && (
        <Popover anchor={list.anchor} onClose={list.close} width={280}>
          <ViewList
            dbRef={dbRef}
            views={views}
            active={active}
            fallbackFor={otherThan}
            onSelectView={onSelectView}
            onRequestDelete={(view) => {
              list.close();
              setDeleting(view);
            }}
            onClose={list.close}
          />
        </Popover>
      )}
      {deleting !== null && <DeleteViewDialog view={deleting} fallbackViewId={otherThan(deleting)} onSelectView={onSelectView} onClose={() => setDeleting(null)} />}
    </div>
  );
}

interface ViewListProps {
  dbRef: ViewTabsProps["dbRef"];
  views: readonly View[];
  active: View;
  fallbackFor: (view: View) => ViewId | undefined;
  onSelectView: (id: ViewId) => void;
  onRequestDelete: (view: View) => void;
  onClose: () => void;
}

/** One row per view, then "Add view". Its menus open inside this surface, so they stack on it. */
function ViewList({ dbRef, views, active, fallbackFor, onSelectView, onRequestDelete, onClose }: ViewListProps) {
  const [menu, setMenu] = useState<RowTarget | null>(null);
  const [editing, setEditing] = useState<RowTarget | null>(null);
  const [renamingId, setRenamingId] = useState<ViewId | null>(null);
  const menuView = views.find((v) => v.config.id === menu?.viewId);
  const select = (id: ViewId) => {
    onClose();
    onSelectView(id);
  };

  const canReorder = views.length > 1 && renamingId === null;
  const moveTo = (from: number, to: number) => {
    const v = views[from];
    if (v === undefined) return;
    const afterViewId = afterViewIdForIndex(views, from, to);
    if (afterViewId !== undefined) void databaseActions.moveView(v.config.id, afterViewId);
  };

  return (
    <div className="vs-list" data-reorder-scope>
      {views.map((v, index) =>
        renamingId === v.config.id ? (
          <RenameRow key={v.config.id} view={v} onDone={() => setRenamingId(null)} />
        ) : (
          <div key={v.config.id} className="vs-row" data-reorder-row={canReorder ? "" : undefined}>
            {canReorder && <ReorderHandle name={v.config.name} index={index} onMove={(to) => moveTo(index, to)} />}
            <button type="button" className="vs-select" aria-current={v === active ? "true" : undefined} onClick={() => select(v.config.id)}>
              <ViewIcon type={v.config.type} size={20} />
              <span className="vs-name">{v.config.name}</span>
              {v === active && <CheckMark size={14} />}
            </button>
            <button type="button" className="vs-more" aria-label={`Actions for ${v.config.name}`} onClick={(e) => setMenu({ viewId: v.config.id, anchor: e.currentTarget })}>
              <IconMore size={18} />
            </button>
          </div>
        ),
      )}
      <AddViewMenu collectionId={dbRef.collectionId} hostPageId={active.hostPageId} onSelectView={select} row />
      {menu !== null && menuView !== undefined && (
        <ViewTabMenu
          view={menuView}
          canDelete={views.length > 1}
          fallbackViewId={fallbackFor(menuView)}
          anchor={menu.anchor}
          point={null}
          onStartRename={() => setRenamingId(menu.viewId)}
          onEdit={() => {
            setEditing(menu);
            onSelectView(menu.viewId);
          }}
          onSelectView={onSelectView}
          onRequestDelete={() => onRequestDelete(menuView)}
          onClose={() => setMenu(null)}
        />
      )}
      {editing !== null && (
        <ViewSettingsMenu anchor={editing.anchor} onClose={() => setEditing(null)} dbRef={{ collectionId: dbRef.collectionId, viewId: editing.viewId }} />
      )}
    </div>
  );
}

/** The row while its view is being renamed. Saved on Enter, on blur, and when the sheet closes under it; Escape cancels. */
function RenameRow({ view, onDone }: { view: View; onDone: () => void }) {
  const [draft, setDraft] = useState(view.config.name);
  const latest = useRef({ draft, name: view.config.name });
  useEffect(() => {
    latest.current = { draft, name: view.config.name };
  });
  const cancelled = useRef(false);
  const save = useRef(() => {
    const name = latest.current.draft.trim();
    if (cancelled.current || name === "" || name === latest.current.name) return;
    latest.current.name = name;
    databaseActions.updateView(view.config.id, (c) => ({ ...c, name }));
  });
  useEffect(() => () => save.current(), []);
  const commit = () => {
    save.current();
    onDone();
  };
  return (
    <div className="vs-row">
      <input
        type="text"
        className="vs-rename"
        aria-label="Rename view"
        enterKeyHint="done"
        maxLength={100}
        autoFocus
        value={draft}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          if (e.key === "Enter") return commit();
          cancelled.current = true;
          onDone();
        }}
      />
    </div>
  );
}
