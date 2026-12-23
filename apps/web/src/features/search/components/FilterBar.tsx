import { type TeamSummary, type UserId } from "@tn/core/contracts";
import type { ReactElement } from "react";
import { IconChevronDown, Menu, MenuItem, Popover, useAnchor } from "../../../common/ui/index.ts";
import {
  hasActiveFilters,
  type EditedRange,
  type SearchFilters,
  type SearchKind,
  type SearchSort,
} from "../store.ts";
import "./FilterBar.css";

export interface FilterBarProps {
  filters: SearchFilters;
  teams: readonly TeamSummary[];
  currentUserId: UserId | null;
  onChange(patch: Partial<SearchFilters>): void;
  onReset(): void;
  /** A filter control was used; the owner puts focus back in its search input. */
  onDone(): void;
}

interface Option<T> {
  value: T;
  label: string;
}

const KINDS: readonly Option<SearchKind>[] = [
  { value: "all", label: "All types" },
  { value: "page", label: "Pages" },
  { value: "row", label: "Rows" },
];

const RANGES: readonly Option<EditedRange>[] = [
  { value: "any", label: "Any time" },
  { value: "day", label: "Past 24 hours" },
  { value: "week", label: "Past 7 days" },
  { value: "month", label: "Past 30 days" },
];

const SORTS: readonly Option<SearchSort>[] = [
  { value: "relevance", label: "Relevance" },
  { value: "edited", label: "Last edited" },
];

interface ChipMenuProps<T> {
  name: string;
  value: T;
  /** The first option is the unfiltered default. */
  options: readonly Option<T>[];
  onPick(value: T): void;
  onDone(): void;
}

/** A filter chip that opens a menu of choices. */
function ChipMenu<T extends string | null>({ name, value, options, onPick, onDone }: ChipMenuProps<T>): ReactElement {
  const menu = useAnchor();
  const selected = options.find((o) => o.value === value) ?? options[0];
  const close = () => {
    menu.close();
    onDone();
  };

  return (
    <>
      <button
        type="button"
        className={`search-filter-bar__chip ${value !== options[0]?.value ? "search-filter-bar__chip--active" : ""}`}
        aria-label={`${name}: ${selected?.label ?? ""}`}
        aria-haspopup="menu"
        aria-expanded={menu.isOpen}
        onClick={menu.isOpen ? close : menu.toggle}
      >
        {selected?.label}
        <IconChevronDown size={12} />
      </button>
      {menu.anchor !== null && (
        <Popover anchor={menu.anchor} onClose={close} width={180}>
          <Menu>
            {options.map((option) => (
              <MenuItem
                key={option.value ?? ""}
                active={option.value === value}
                onSelect={() => {
                  onPick(option.value);
                  close();
                }}
              >
                {option.label}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      )}
    </>
  );
}

/** Compact filter controls for search queries: title-only, team, creator, edited range, kind, sort. */
export function FilterBar({ filters, teams, currentUserId, onChange, onReset, onDone }: FilterBarProps): ReactElement {
  const mine = currentUserId !== null && filters.createdBy === currentUserId;
  const toggle = (label: string, on: boolean, patch: Partial<SearchFilters>) => (
    <button
      type="button"
      className={`search-filter-bar__chip ${on ? "search-filter-bar__chip--active" : ""}`}
      aria-pressed={on}
      onClick={() => {
        onChange(patch);
        onDone();
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="search-filter-bar" role="group" aria-label="Search filters">
      {toggle("Title only", filters.titleOnly, { titleOnly: !filters.titleOnly })}
      {currentUserId !== null && toggle("Created by me", mine, { createdBy: mine ? null : currentUserId })}

      <ChipMenu name="Kind" value={filters.kind} options={KINDS} onPick={(kind) => onChange({ kind })} onDone={onDone} />
      {teams.length > 0 && (
        <ChipMenu
          name="Team"
          value={filters.teamId}
          options={[{ value: null, label: "All teams" }, ...teams.map((t) => ({ value: t.id, label: t.name }))]}
          onPick={(teamId) => onChange({ teamId })}
          onDone={onDone}
        />
      )}
      <ChipMenu
        name="Edited"
        value={filters.editedRange}
        options={RANGES}
        onPick={(editedRange) => onChange({ editedRange })}
        onDone={onDone}
      />
      <ChipMenu name="Sort" value={filters.sort} options={SORTS} onPick={(sort) => onChange({ sort })} onDone={onDone} />

      {hasActiveFilters(filters) && (
        <button
          type="button"
          className="search-filter-bar__reset"
          onClick={() => {
            onReset();
            onDone();
          }}
        >
          Clear
        </button>
      )}
    </div>
  );
}
