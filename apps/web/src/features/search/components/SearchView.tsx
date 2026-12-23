import { SEARCH_Q_MAX } from "@tn/core/contracts";
import { useEffect, useId, useRef } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { IconSearch } from "../../../common/ui/index.ts";
import { searchStore } from "../store.ts";
import { FilterBar } from "./FilterBar.tsx";
import { NoResults } from "./NoResults.tsx";
import "./SearchModal.css";
import { SearchResultsList } from "./SearchResultsList.tsx";
import { useSearchPanel } from "./useSearchPanel.ts";

export interface SearchViewProps {
  initialQuery?: string;
}

/** Full-page search route view (/u/:n/w/:slug/search). */
export function SearchView({ initialQuery = "" }: SearchViewProps): ReactElement {
  const panel = useSearchPanel(true);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const optionId = (i: number): string => `${baseId}-hit-${i}`;

  useEffect(() => {
    if (initialQuery !== "" && panel.ctx !== undefined) {
      searchStore.actions.setQuery(initialQuery, panel.ctx);
    }
  }, [initialQuery, panel.ctx]);

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      panel.moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      panel.moveActive(-1);
    } else if (e.key === "Enter") {
      if (panel.stale) {
        if (!e.metaKey && !e.ctrlKey) panel.holdEnter((item) => panel.navigateTo(item.pageId));
        return;
      }
      const target = panel.items[panel.cur];
      if (target === undefined) return;
      if (e.metaKey || e.ctrlKey) panel.openInNewTab(target.pageId);
      else panel.navigateTo(target.pageId);
    }
  };

  return (
    <div className="search-view">
      <div className="search-view__box">
        <div className="search-modal__input">
          <IconSearch size={20} />
          <input
            ref={inputRef}
            maxLength={SEARCH_Q_MAX}
            role="combobox"
            aria-label="Search workspace"
            aria-expanded="true"
            aria-controls={listId}
            placeholder={`Search in ${panel.workspaceName}...`}
            value={panel.query}
            onChange={(e) => {
              searchStore.actions.setQuery(e.target.value, panel.ctx);
              panel.setActive(0);
            }}
            onKeyDown={onInputKeyDown}
          />
        </div>
        <FilterBar
          filters={panel.filters}
          teams={panel.teams}
          currentUserId={panel.userId}
          onChange={(patch) => {
            searchStore.actions.setFilters(patch, panel.ctx);
            panel.setActive(0);
          }}
          onReset={() => {
            searchStore.actions.resetFilters(panel.ctx);
            panel.setActive(0);
          }}
          onDone={() => inputRef.current?.focus()}
        />
        <SearchResultsList
          listId={listId}
          heading={panel.showRecents ? "Recent" : "Results"}
          items={panel.items}
          markQuery={panel.markQuery}
          activeIndex={panel.cur}
          optionId={optionId}
          loading={panel.loading}
          loadingMore={panel.loadingMore}
          stale={panel.stale}
          hasMore={!panel.showRecents && panel.nextCursor !== null}
          offlineNote={panel.offlineNote}
          error={panel.error}
          emptyText={panel.showRecents ? "No recent pages" : <NoResults query={panel.query} />}
          onHover={panel.setActive}
          onSelect={(item) => panel.navigateTo(item.pageId)}
          onLoadMore={() => void searchStore.actions.loadMore(panel.ctx)}
        />
      </div>
    </div>
  );
}
