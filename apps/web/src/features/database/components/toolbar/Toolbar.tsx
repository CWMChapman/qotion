import { useEffect, useRef } from "react";
import { type PageId, type RowId, RowProps, type ViewConfigParsed, measureFilter } from "@tn/core/contracts";
import { type QueryContext, type QuickFilterState, type Schema, dayKeyInZone } from "@tn/core/domain";
import {
  IconFilter,
  IconMore,
  IconSort,
  useAnchor,
} from "../../../../common/ui/index.ts";
import { useLocation } from "../../../../common/routing/index.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import type { DbRef } from "../../selectors.ts";
import { useDatabase } from "../../useStore.ts";
import { newRowProps } from "../view-body/helpers.ts";
import { NewButton } from "./NewButton.tsx";
import { requestFilterOpen } from "./filterOpenRequest.ts";
import { SearchToggle } from "./SearchToggle.tsx";
import { SortMenu } from "./SortMenu.tsx";
import { useLiveViewConfig } from "./hooks.ts";
import { ViewSettingsMenu } from "./ViewSettingsMenu.tsx";
import "./Toolbar.css";

export interface ToolbarProps {
  dbRef: DbRef;
  /** Whether the chip row (sorts, filters, quick filters, group) is showing. */
  chipsOpen: boolean;
  onToggleChips: () => void;
  /** The user cannot edit the database: no "New". */
  readOnly?: boolean;
  /** Called with the new row's id after "New" creates it. */
  onOpen: (rowId: RowId) => void;
}

function hasNoFilterRules(config: ViewConfigParsed | undefined): boolean {
  if (config === undefined) return false;
  return config.filter === undefined || (config.filter.wrapsRoot !== true && measureFilter(config.filter).rules === 0);
}

/** The view's new-row values, plus "today" for a calendar's date property. Invalid values are dropped. */
function toolbarRowProps(view: { config: ViewConfigParsed; schema: Schema; ctx: QueryContext }, quick: QuickFilterState | undefined): RowProps {
  const { config, schema, ctx } = view;
  const defaults = newRowProps(view, {}, quick);
  const by = config.calendarBy;
  const withDate =
    config.type === "calendar" && by !== undefined && schema.get(by)?.type === "date" && defaults[by] === undefined
      ? { ...defaults, [by]: { start: dayKeyInZone(ctx.now, ctx.zone) } }
      : defaults;
  const parsed = RowProps.safeParse(withDate);
  return parsed.success ? parsed.data : {};
}

/** Once the peek over a just-created row closes, brings that row into view. Returns how to name that row. */
function useRevealAfterPeek(): (rowId: RowId) => void {
  const peek = new URLSearchParams(useLocation().search).get("peek");
  const created = useRef<RowId | null>(null);
  const previous = useRef(peek);
  useEffect(() => {
    const from = previous.current;
    previous.current = peek;
    if (peek !== null || from === null || from !== created.current) return;
    created.current = null;
    document.querySelector(`[data-row-id="${from}"]`)?.scrollIntoView({ block: "nearest" });
  }, [peek]);
  return (rowId) => {
    created.current = rowId;
  };
}

/** The icon row at the right of the view tabs: filter, sort, search, view settings, and the New button. */
export function Toolbar({ dbRef, chipsOpen, onToggleChips, readOnly, onOpen }: ToolbarProps) {
  const schema = useDatabase((s) => databaseSelectors.schema(s, dbRef.collectionId));
  const quick = useDatabase((s) => s.local[dbRef.viewId]?.quick);
  const sortMenu = useAnchor();
  const settings = useAnchor();
  const config = useLiveViewConfig(dbRef);
  const filterActive = config?.filter !== undefined || (config?.quickFilters.length ?? 0) > 0;
  const noRules = hasNoFilterRules(config);
  const sorted = (config?.sorts.length ?? 0) > 0;
  const revealAfterPeek = useRevealAfterPeek();

  const onFilter = () => {
    // With nothing to show yet, go straight to "Filter by…".
    if (!chipsOpen && noRules) requestFilterOpen(dbRef.viewId);
    onToggleChips();
  };

  const onNew = (templateId?: PageId | null) => {
    if (config === undefined) return;
    const ctx: QueryContext = { now: new Date(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, weekStart: 1 };
    // A failed create is already reported by the store as a notice; nothing else to do here.
    // First, not last: the row is where the click was.
    databaseActions.createRow(dbRef, { props: toolbarRowProps({ config, schema, ctx }, quick), afterRowId: null, ...(templateId === undefined ? {} : { templateId }) }).then(
      (rowId) => {
        revealAfterPeek(rowId);
        onOpen(rowId);
      },
      () => undefined,
    );
  };

  return (
    <div className="view-tools">
      <button type="button" className={`icon-btn ${filterActive || chipsOpen ? "accent" : ""}`} title="Filter" aria-label="Filter" aria-pressed={chipsOpen} onClick={onFilter}>
        <IconFilter />
      </button>
      <button type="button" className={`icon-btn ${sorted ? "accent" : ""}`} title="Sort" aria-label="Sort" aria-expanded={sortMenu.isOpen} onClick={sortMenu.toggle}>
        <IconSort />
      </button>
      <SearchToggle viewId={dbRef.viewId} />
      <button type="button" className="icon-btn hide-sm" title="View settings" aria-label="More" aria-expanded={settings.isOpen} onClick={settings.toggle}>
        <IconMore />
      </button>
      <NewButton dbRef={dbRef} disabled={config === undefined} readOnly={readOnly} onNew={onNew} />
      {sortMenu.isOpen && <SortMenu anchor={sortMenu.anchor} onClose={sortMenu.close} dbRef={dbRef} />}
      {settings.isOpen && <ViewSettingsMenu anchor={settings.anchor} onClose={settings.close} dbRef={dbRef} />}
    </div>
  );
}
