import { useCallback, useEffect, useId, useRef } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { createPortal } from "react-dom";
import { SEARCH_Q_MAX } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { useBackToClose } from "../../../common/ui/useBackToClose.ts";
import { searchStore } from "../store.ts";
import { useSearchStore } from "../useStore.ts";
import { FilterBar } from "./FilterBar.tsx";
import { NoResults } from "./NoResults.tsx";
import { cycleFocus, onInputKey } from "./paletteKeys.ts";
import { SearchHeader } from "./SearchHeader.tsx";
import "./SearchModal.css";
import { SearchResultsList } from "./SearchResultsList.tsx";
import { useFocusReturn } from "./useFocusReturn.ts";
import { usePaletteOpen } from "./usePaletteOpen.ts";
import { type DisplayItem, useSearchPanel } from "./useSearchPanel.ts";

export interface SearchModalProps {
  onClose?: () => void;
}

/** Cmd+K modal: type to search pages and rows; with no query, recently visited pages. */
export function SearchModal({ onClose }: SearchModalProps): ReactElement | null {
  const storeOpen = useSearchStore((s) => s.open);
  const isVisible = onClose !== undefined || storeOpen;
  const panel = useSearchPanel(isVisible);
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const optionId = (i: number): string => `${baseId}-hit-${i}`;
  const activeId = panel.items.length === 0 ? undefined : optionId(panel.cur);
  const listId = `${baseId}-list`;

  const handleClose = useCallback(() => {
    searchStore.actions.closeSearch();
    onClose?.();
  }, [onClose]);

  // On a phone Back closes the palette and stays on the page (desktop: usePaletteOpen).
  useBackToClose(useIsMobile() && isVisible, handleClose);

  const stayOnTarget = useFocusReturn(isVisible, inputRef);
  usePaletteOpen({ isVisible, inputRef, setActive: panel.setActive, close: handleClose });
  const focusInput = () => inputRef.current?.focus();
  const changeQuery = (query: string) => {
    searchStore.actions.setQuery(query, panel.ctx);
    panel.setActive(0);
  };

  const go = useCallback(
    (item: DisplayItem | undefined) => {
      if (item === undefined) return;
      stayOnTarget();
      handleClose();
      panel.navigateTo(item.pageId);
    },
    [handleClose, panel, stayOnTarget],
  );

  useEffect(() => {
    if (activeId !== undefined) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (!isVisible) return null;

  const onDialogKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // An open filter menu (portaled, but a React child) handles its own keys.
    if (e.target instanceof Element && e.target.closest(".popover") !== null) return;
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      cycleFocus(e.currentTarget, e.shiftKey ? -1 : 1);
    }
  };

  return createPortal(
    <div
      className="search-modal-backdrop"
      onMouseDown={(e) => {
        // Without this the press would move focus to the body after it was handed back.
        e.preventDefault();
        handleClose();
      }}
    >
      <div
        className="search-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        // A press on plain dialog space then keeps focus inside, so Escape still works.
        tabIndex={-1}
      >
        <SearchHeader
          hasQuery={panel.query !== ""}
          onClear={() => (changeQuery(""), focusInput())}
          onCancel={handleClose}
        >
          <input
            ref={inputRef}
            maxLength={SEARCH_Q_MAX}
            role="combobox"
            aria-label="Search"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={activeId}
            enterKeyHint="search"
            placeholder={`Search in ${panel.workspaceName}...`}
            value={panel.query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={(e) => onInputKey(e, { panel, go, close: handleClose })}
          />
        </SearchHeader>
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
          onDone={focusInput}
        />
        <SearchResultsList
          listId={listId}
          heading={panel.showRecents ? "Recent" : "Best matches"}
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
          emptyText={panel.showRecents ? <span className="search-modal__no-recents">No recent pages</span> : <NoResults query={panel.query} />}
          onHover={panel.setActive}
          onSelect={go}
          onLoadMore={() => void searchStore.actions.loadMore(panel.ctx).then(focusInput)}
        />
        <div className="search-modal__footer">↵ Open · ⌘↵ Open in new tab</div>
      </div>
    </div>,
    document.body,
  );
}
