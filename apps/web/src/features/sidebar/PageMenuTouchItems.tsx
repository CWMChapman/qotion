import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { IconArrowDown, IconArrowUp, IconPlus, MenuItem } from "../../common/ui/index.ts";
import { sidebarActions, sidebarSelectors } from "./store.ts";
import { addUnder } from "./treeRow.tsx";
import { useSidebar } from "./useStore.ts";

interface TouchItemsProps {
  pageId: PageId;
  workspace: { n: string; slug: string } | null;
  /** A favorite row reorders the favorites; a tree row reorders its siblings. */
  favorite: boolean;
  onClose: () => void;
}

function MoveItems({ at, count, onMove }: { at: number; count: number; onMove: (to: number) => void }): ReactElement {
  return (
    <>
      <MenuItem disabled={at <= 0} onSelect={() => onMove(at - 1)}>
        <IconArrowUp size={15} />
        <span>Move up</span>
      </MenuItem>
      <MenuItem disabled={at < 0 || at >= count - 1} onSelect={() => onMove(at + 1)}>
        <IconArrowDown size={15} />
        <span>Move down</span>
      </MenuItem>
    </>
  );
}

/** The id the page follows once it sits at index `to` of `ids`; `null` for first. */
function afterIdAt(ids: readonly PageId[], at: number, to: number): PageId | null {
  const others = ids.filter((_, i) => i !== at);
  return others[to - 1] ?? null;
}

function FavoriteItems({ pageId, onClose }: Pick<TouchItemsProps, "pageId" | "onClose">): ReactElement {
  const favorites = useSidebar((s) => s.favorites);
  const ids = (favorites ?? []).map((item) => item.pageId);
  const at = ids.indexOf(pageId);
  return (
    <MoveItems
      at={at}
      count={ids.length}
      onMove={(to) => {
        void sidebarActions.reorderFavorite(pageId, afterIdAt(ids, at, to));
        onClose();
      }}
    />
  );
}

function TreeItems({ pageId, workspace, onClose }: Omit<TouchItemsProps, "favorite">): ReactElement | null {
  const page = useSidebar((s) => s.pages[pageId]);
  const isDatabase = useSidebar((s) => s.databaseIds?.[pageId] === true);
  const siblings = useSidebar((s) => (s.pages[pageId] === undefined ? undefined : sidebarSelectors.childrenOf(s, s.pages[pageId])));
  const childIds = useSidebar((s) => {
    const teamId = s.pages[pageId]?.teamId;
    return teamId === undefined ? undefined : sidebarSelectors.childrenOf(s, { parentType: "page", parentPageId: pageId, teamId });
  });
  if (page === undefined || siblings === undefined || childIds === undefined) return null;
  const at = siblings.indexOf(pageId);
  return (
    <>
      <MenuItem
        onSelect={() => {
          onClose();
          addUnder({ page, childIds, isDatabase, workspace });
        }}
      >
        <IconPlus size={15} />
        <span>{isDatabase ? "New row" : "Add sub-page"}</span>
      </MenuItem>
      <MoveItems
        at={at}
        count={siblings.length}
        onMove={(to) => {
          const parentPageId = page.parentType === "page" ? page.parentPageId : null;
          void sidebarActions.move(pageId, { teamId: page.teamId, parentPageId, afterId: afterIdAt(siblings, at, to) });
          onClose();
        }}
      />
    </>
  );
}

/** What a phone's row sheet has instead of the hover "+" and HTML5 drag. */
export function PageMenuTouchItems({ favorite, ...props }: TouchItemsProps): ReactElement | null {
  return favorite ? <FavoriteItems pageId={props.pageId} onClose={props.onClose} /> : <TreeItems {...props} />;
}
