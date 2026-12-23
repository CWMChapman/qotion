import { Fragment, type ReactElement, type ReactNode } from "react";
import { ResultRow } from "./ResultRow.tsx";
import type { DisplayItem } from "./useSearchPanel.ts";

export interface SearchResultsListProps {
  listId: string;
  heading: string;
  items: readonly DisplayItem[];
  /** The query `items` answer. */
  markQuery: string;
  activeIndex: number;
  optionId: (index: number) => string;
  loading: boolean;
  loadingMore: boolean;
  /** The listed items answer an earlier query. */
  stale?: boolean;
  hasMore: boolean;
  offlineNote?: string | null;
  error: string | null;
  emptyText: ReactNode;
  onHover: (index: number) => void;
  onSelect: (item: DisplayItem) => void;
  onLoadMore: () => void;
}

interface ListStateProps {
  loading: boolean;
  stale: boolean;
  empty: boolean;
  error: string | null;
  emptyText: ReactNode;
}

function ListState({ loading, stale, empty, error, emptyText }: ListStateProps): ReactElement | null {
  if (loading) return stale || empty ? <div className="search-modal__status">Searching…</div> : null;
  return empty && error === null ? <div className="search-modal__empty">{emptyText}</div> : null;
}

/** Shared search/recents results listbox with empty, error, loading, and cursor paging states. */
export function SearchResultsList({
  listId,
  heading,
  items,
  markQuery,
  activeIndex,
  optionId,
  loading,
  loadingMore,
  stale = false,
  hasMore,
  offlineNote = null,
  error,
  emptyText,
  onHover,
  onSelect,
  onLoadMore,
}: SearchResultsListProps): ReactElement {
  return (
    <div
      id={listId}
      className={`search-modal__results ${stale ? "search-modal__results--stale" : ""}`}
      role="listbox"
      aria-label="Results"
      aria-busy={stale}
    >
      <div className="search-modal__heading">{heading}</div>
      {offlineNote !== null && <div className="search-modal__status" role="status">{offlineNote}</div>}
      {error !== null && <div className="search-modal__error">{error}</div>}
      {items.map((item, i) => (
        <Fragment key={item.key}>
          {item.group !== undefined && item.group !== items[i - 1]?.group && (
            <div className="search-modal__group" aria-hidden="true">{item.group}</div>
          )}
          <ResultRow
            id={optionId(i)}
            title={item.title}
            markQuery={markQuery}
            parentTitle={item.parentTitle}
            icon={item.icon}
            isDatabase={item.isDatabase}
            snippet={item.snippet}
            updatedAt={item.updatedAt}
            active={i === activeIndex}
            onHover={() => onHover(i)}
            onSelect={() => onSelect(item)}
          />
        </Fragment>
      ))}
      <ListState loading={loading} stale={stale} empty={items.length === 0} error={error} emptyText={emptyText} />
      {hasMore && !stale && (
        <button
          type="button"
          className="search-modal__more"
          aria-disabled={loadingMore}
          // A press must not take focus from the search input.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onLoadMore}
        >
          {loadingMore ? "Loading..." : "Load more"}
        </button>
      )}
    </div>
  );
}
