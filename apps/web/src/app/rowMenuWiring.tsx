// Hands the database row menu the Favorites, comment and icon-picker features (see database/rowMenuPorts.ts).
import { PageId } from "@tn/core/contracts";
import { requestPageComment } from "../features/comments/index.ts";
import { registerRowMenuPorts } from "../features/database/index.ts";
import { PageIconPicker } from "../features/page/index.ts";
import { sidebarActions, sidebarStore } from "../features/sidebar/index.ts";

registerRowMenuPorts({
  favorites: {
    subscribe: sidebarStore.subscribe,
    has: (rowId) => sidebarStore.getState().favorites.some((item) => item.pageId === rowId),
    toggle: (rowId) => {
      const pageId = PageId.parse(rowId);
      const has = sidebarStore.getState().favorites.some((item) => item.pageId === pageId);
      void (has ? sidebarActions.removeFavorite(pageId) : sidebarActions.addFavorite(pageId));
    },
  },
  requestComment: (rowId) => requestPageComment(PageId.parse(rowId)),
  IconPicker: ({ anchor, point, currentIcon, onSelect, onClose }) => <PageIconPicker anchor={anchor} point={point} currentIcon={currentIcon} onSelect={onSelect} onClose={onClose} />,
});
