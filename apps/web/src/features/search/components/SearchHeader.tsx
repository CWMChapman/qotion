import type { ReactElement, ReactNode } from "react";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { IconClose, IconSearch } from "../../../common/ui/index.ts";

export interface SearchHeaderProps {
  /** The search input. */
  children: ReactNode;
  hasQuery: boolean;
  onClear: () => void;
  onCancel: () => void;
}

/** The palette's input row; on a phone it also has a clear button and Cancel. */
export function SearchHeader({ children, hasQuery, onClear, onCancel }: SearchHeaderProps): ReactElement {
  const mobile = useIsMobile();
  return (
    <div className="search-modal__input">
      <IconSearch size={20} />
      {children}
      {mobile && hasQuery && (
        <button
          type="button"
          className="search-modal__clear"
          aria-label="Clear search"
          // A press must not take focus (and the keyboard) from the input.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClear}
        >
          <IconClose />
        </button>
      )}
      {mobile && (
        <button type="button" className="search-modal__cancel" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}
