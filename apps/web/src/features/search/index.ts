// Public API of the search feature.
export { SearchModal, type SearchModalProps } from "./components/SearchModal.tsx";
export { closeSearch, isSearchOpen, openSearch } from "./store.ts";
export {
  listRecents,
  recentsKey,
  recordRecentPage,
  subscribeRecents,
  type RecentPageEntry,
  type RecordRecentPageInput,
} from "./recents.ts";
export { useLiveRecents, useRecentlyEdited, useRecents } from "./components/useLiveRecents.ts";
export { searchRoutes } from "./routes.ts";
export { searchApi } from "./api.ts";
