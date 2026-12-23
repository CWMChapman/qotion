import { useRef, useState } from "react";
import type { View, ViewId } from "@tn/core/contracts";
import { type AnchorPoint, ViewIcon } from "../../../../common/ui/index.ts";
// The app breakpoint, safe where `matchMedia` is missing (jsdom).
import { useSheetMode } from "../../../../common/ui/SheetStack.tsx";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { AddViewMenu } from "./AddViewMenu.tsx";
import { MobileViewSwitcher } from "./MobileViewSwitcher.tsx";
import { MoreViewsMenu } from "./MoreViewsMenu.tsx";
import { useTabFit } from "./useTabFit.ts";
import { resolveDropAnchor, useViewTabDrag } from "./useViewTabDrag.ts";
import { ViewSettingsMenu } from "./ViewSettingsMenu.tsx";
import { ViewTabItem } from "./ViewTabItem.tsx";
import { ViewTabMenu } from "./ViewTabMenu.tsx";
import type { ViewTabsProps } from "./viewTabsProps.ts";
import "./ViewTabs.css";

interface MenuState {
  view: View;
  anchor: HTMLElement;
  point: AnchorPoint | null;
}

/** The database's views: a tab strip on desktop, one switcher pill on mobile. */
export function ViewTabs(props: ViewTabsProps) {
  const Variant = useSheetMode() ? MobileViewSwitcher : DesktopViewTabs;
  return <Variant {...props} />;
}

/** View tabs that collapse the ones that don't fit into a "N more…" menu, like Notion. */
function DesktopViewTabs({ dbRef, onSelectView }: ViewTabsProps) {
  const views = useDatabase((s) => databaseSelectors.siblings(s, dbRef.viewId));
  const activeIndex = views.findIndex((v) => v.config.id === dbRef.viewId);
  const active = views[activeIndex];
  const wrap = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const fit = useTabFit({ wrap, measure }, activeIndex, views);
  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [editing, setEditing] = useState<{ viewId: ViewId; anchor: HTMLElement } | null>(null);
  const [renamingId, setRenamingId] = useState<ViewId | null>(null);

  const shown = active === undefined ? [] : fit === null ? views : views.filter((_, i) => fit.includes(i));
  const onMove = (id: ViewId, afterId: ViewId | null) => void databaseActions.moveView(id, afterId);
  const drag = useViewTabDrag(stripRef, { views, shown, onMove });
  if (active === undefined) return null;

  const nudge = (id: ViewId, index: number, by: -1 | 1) => {
    const anchor = resolveDropAnchor(views, shown, { id, at: by < 0 ? index - 1 : index + 2 });
    if (anchor !== undefined) onMove(id, anchor);
  };

  const rename = (v: View, name: string | null) => {
    setRenamingId(null);
    const trimmed = name?.trim() ?? "";
    if (trimmed !== "" && trimmed !== v.config.name) databaseActions.updateView(v.config.id, (c) => ({ ...c, name: trimmed }));
  };
  const edit = ({ view, anchor }: MenuState) => {
    setEditing({ viewId: view.config.id, anchor: anchor.isConnected ? anchor : (wrap.current ?? anchor) });
    onSelectView(view.config.id);
  };

  return (
    <div className="view-tabs-fit" ref={wrap}>
      <div className="view-tabs-measure" ref={measure} aria-hidden="true">
        {views.map((v) => (
          <span key={v.config.id} className="view-tab">
            <ViewIcon type={v.config.type} size={14} />
            <span>{v.config.name}</span>
          </span>
        ))}
      </div>
      <div className={`view-tabs-strip${drag.draggingId === null ? "" : " is-dragging"}`} ref={stripRef}>
        {shown.map((v, index) => (
          <ViewTabItem
            key={v.config.id}
            view={v}
            state={{ isActive: v.config.id === active.config.id, renaming: renamingId === v.config.id, menuOpen: menuState?.view.config.id === v.config.id }}
            drag={
              views.length > 1
                ? {
                    offset: drag.offsetFor(index),
                    dragging: drag.draggingId === v.config.id,
                    onPointerDown: (e) => drag.start(e, v.config.id),
                    consumeDrag: drag.consumeDrag,
                    onNudge: (by) => nudge(v.config.id, index, by),
                  }
                : undefined
            }
            onRename={(name) => rename(v, name)}
            onSelect={() => onSelectView(v.config.id)}
            onOpenMenu={(anchor, point) => setMenuState({ view: v, anchor, point })}
          />
        ))}
      </div>
      {shown.length < views.length && <MoreViewsMenu views={views} activeId={active.config.id} hiddenCount={views.length - shown.length} onSelectView={onSelectView} />}
      <AddViewMenu collectionId={dbRef.collectionId} hostPageId={active.hostPageId} onSelectView={onSelectView} />
      {menuState !== null && (
        <ViewTabMenu
          view={menuState.view}
          canDelete={views.length > 1}
          fallbackViewId={menuState.view.config.id === active.config.id ? views.find((v) => v.config.id !== menuState.view.config.id)?.config.id : undefined}
          anchor={menuState.anchor}
          point={menuState.point}
          onStartRename={() => setRenamingId(menuState.view.config.id)}
          onEdit={() => edit(menuState)}
          onSelectView={onSelectView}
          onClose={() => setMenuState(null)}
        />
      )}
      {editing !== null && (
        <ViewSettingsMenu anchor={editing.anchor} onClose={() => setEditing(null)} dbRef={{ collectionId: dbRef.collectionId, viewId: editing.viewId }} align="start" />
      )}
    </div>
  );
}
