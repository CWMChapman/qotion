import { useRef, useState } from "react";
import type { ReactElement } from "react";
import type { FavoriteItem } from "@tn/core/contracts";
import { activeWorkspace, Link, pagePath, useLocation } from "../../common/routing/index.ts";
import { IconMore, IconPage, IconTable } from "../../common/ui/index.ts";
import { useDrag } from "./dragContext.tsx";
import { PageMenu } from "./PageMenu.tsx";
import { sidebarActions } from "./store.ts";
import { TreeRenameInput } from "./TreeRowParts.tsx";
import { useRenameFocus } from "./useRenameFocus.ts";
import { useRowMenuPress } from "./useRowMenuPress.ts";
import { useSidebar } from "./useStore.ts";
import { dropOnFavoritesHeader, useFavoriteDrop } from "./useTreeDrop.ts";
import "./FavoritesSection.css";

interface FavoriteRowProps {
  item: FavoriteItem;
  index: number;
  favorites: readonly FavoriteItem[];
  onNavigate: () => void;
}

function FavoriteIcon({ item, isDatabase }: { item: FavoriteItem; isDatabase: boolean }): ReactElement | string {
  if (item.icon !== null) return item.icon;
  return isDatabase || item.collectionId !== null ? <IconTable size={16} /> : <IconPage size={16} />;
}

function FavoriteRow({ item, index, favorites, onNavigate }: FavoriteRowProps): ReactElement {
  const { pathname } = useLocation();
  const drag = useDrag();
  const [renaming, setRenaming] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const press = useRowMenuPress(rowRef, () => setMenuAnchor(moreRef.current ?? rowRef.current), renaming);
  const drop = useFavoriteDrop({ item, index, favorites });
  const focusRowAfterRename = useRenameFocus(rowRef, renaming);
  const isDatabase = useSidebar((s) => s.databaseIds?.[item.pageId] === true);
  const workspace = activeWorkspace(pathname);
  const href = workspace === null ? "/" : pagePath(workspace, item.pageId);
  const label = item.title === "" ? "Untitled" : item.title;

  return (
    <>
      <div
        ref={rowRef}
        className={pathname === href ? "sb-item sb-page active" : "sb-item sb-page"}
        draggable={press.draggable}
        data-favorite-id={item.pageId}
        onContextMenu={press.onContextMenu}
        onDragStart={(event) => {
          event.dataTransfer?.setData("text/plain", item.pageId);
          drag.setDraggingFavorite(item.pageId);
        }}
        onDragEnd={() => drag.setDraggingFavorite(null)}
        onDragOver={drop.onDragOver}
        onDrop={drop.onDrop}
      >
        {renaming ? (
          <TreeRenameInput
            title={item.title}
            label="Rename favorite page"
            onKeyExit={focusRowAfterRename}
            onCancel={() => setRenaming(false)}
            onCommit={(value) => {
              setRenaming(false);
              const title = value.trim();
              if (title !== item.title) void sidebarActions.rename(item.pageId, title);
            }}
          />
        ) : (
          <>
            <Link className="sb-link" to={href} onClick={onNavigate}>
              <span className="sb-emoji">
                <FavoriteIcon item={item} isDatabase={isDatabase} />
              </span>
              <span
                className="sb-text"
                onDoubleClick={(event) => {
                  event.preventDefault();
                  setRenaming(true);
                }}
              >
                {label}
              </span>
            </Link>
            <div className={menuAnchor !== null ? "sb-row-actions open" : "sb-row-actions"}>
              <button
                ref={moreRef}
                type="button"
                className="icon-btn"
                title={`Actions for ${label}`}
                aria-label={`Favorite actions for ${label}`}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  // Read now: React may run the updater after the event has dropped `currentTarget`.
                  const button = event.currentTarget;
                  setMenuAnchor((cur) => (cur === null ? button : null));
                }}
              >
                <IconMore size={14} />
              </button>
            </div>
          </>
        )}
      </div>
      <PageMenu
        pageId={item.pageId}
        href={href}
        workspace={workspace}
        anchor={menuAnchor}
        onClose={() => setMenuAnchor(null)}
        onRename={() => setRenaming(true)}
        favorite
      />
    </>
  );
}

const EMPTY_FAVORITES: readonly FavoriteItem[] = [];

/** Per-user Favorites section rendered at the top of the sidebar when non-empty. */
export function FavoritesSection({ onNavigate }: { onNavigate: () => void }): ReactElement | null {
  const favorites = useSidebar((s) => s.favorites ?? EMPTY_FAVORITES);
  const drag = useDrag();
  if (favorites.length === 0) return null;

  return (
    <section className="sb-favorites-section" aria-label="Favorites">
      <div
        className="sb-label"
        onDragOver={(event) => {
          if (drag.draggingId !== null) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          dropOnFavoritesHeader(drag);
        }}
      >
        <span className="sb-text">Favorites</span>
      </div>
      <div className="sb-favorites-list">
        {favorites.map((item, index) => (
          <FavoriteRow
            key={item.pageId}
            item={item}
            index={index}
            favorites={favorites}
            onNavigate={onNavigate}
          />
        ))}
      </div>
    </section>
  );
}
