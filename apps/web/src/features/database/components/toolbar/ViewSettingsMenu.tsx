import { liveViewConfig, schemaOf } from "@tn/core/domain";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type PropertyDefParsed, type ViewConfigParsed, measureFilter } from "@tn/core/contracts";
import { IconChevronLeft, IconChevronRight, IconFilter, IconLink, IconPage, IconSort, IconTable, Menu, MenuItem, MenuSeparator, Popover } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { BoardLayoutSettings, LayoutPicker } from "./BoardLayoutSettings.tsx";
import { FilterByList } from "./FilterByList.tsx";
import { GroupFields } from "./GroupMenu.tsx";
import { useDefs, useViewConfig } from "./hooks.ts";
import { PropertyVisibility } from "./PropertyVisibility.tsx";
import { RuleTree } from "./RuleTree.tsx";
import { SortRules } from "./SortMenu.tsx";
import { copyViewLink } from "./viewLink.ts";
import { ViewNameInput } from "./ViewNameInput.tsx";
import "./ViewSettingsMenu.css";

const PAGES = { properties: "Property visibility", filter: "Filter", sort: "Sort", group: "Group" } as const;
type Page = keyof typeof PAGES;

export interface ViewSettingsMenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  dbRef: DbRef;
  align?: "start" | "end";
}

/** "View settings": name, layout, property visibility, filter, sort, group and the view's link. */
export function ViewSettingsMenu({ anchor, onClose, dbRef, align = "end" }: ViewSettingsMenuProps) {
  const [page, setPage] = useState<Page | null>(null);
  return (
    <Popover anchor={anchor} onClose={onClose} width={page === "filter" ? 420 : 320} align={align}>
      <div className="view-settings" role="dialog" aria-label="View settings">
        {page === null ? (
          <SettingsRoot dbRef={dbRef} onOpen={setPage} />
        ) : (
          <>
            <button type="button" className="view-settings-back" aria-label="Back to view settings" onClick={() => setPage(null)}>
              <IconChevronLeft /> {PAGES[page]}
            </button>
            <SubPage>
              <SettingsPage page={page} dbRef={dbRef} />
            </SubPage>
          </>
        )}
      </div>
    </Popover>
  );
}

/** Takes the focus when a subpage opens, unless something inside it (a menu, a field) already did. */
function SubPage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null || el.contains(document.activeElement)) return;
    const target = el.querySelector<HTMLElement>(".pv-toggle:not(:disabled)") ?? el.querySelector<HTMLElement>("button:not(:disabled), input");
    target?.focus({ preventScroll: true });
  }, []);
  return <div ref={ref}>{children}</div>;
}

function SettingsPage({ page, dbRef }: { page: Page; dbRef: DbRef }) {
  const config = useViewConfig(dbRef.viewId);
  if (page === "properties") return <PropertyVisibility dbRef={dbRef} />;
  if (page === "sort") return <SortRules dbRef={dbRef} />;
  if (page === "group") return <GroupFields dbRef={dbRef} />;
  if (config?.filter === undefined) return <FilterByList dbRef={dbRef} />;
  return (
    <div className="rules-pop">
      <RuleTree dbRef={dbRef} />
    </div>
  );
}

const nameOf = (defs: readonly PropertyDefParsed[], id: string | undefined) => defs.find((d) => d.id === id)?.name;

/** The current value shown at the right of each settings row. */
function rowValues(defs: readonly PropertyDefParsed[], config: ViewConfigParsed | undefined): Record<Page, string | number | undefined> {
  const rules = config?.filter === undefined || config.filter.wrapsRoot === true ? 0 : measureFilter(config.filter).rules;
  return {
    properties: defs.filter((d) => d.type === "title" || config?.visible.includes(d.id)).length,
    filter: rules === 0 ? undefined : rules,
    sort: config?.sorts.length || undefined,
    group: nameOf(defs, config?.group?.propertyId),
  };
}

function SettingsRoot({ dbRef, onOpen }: { dbRef: DbRef; onOpen: (page: Page) => void }) {
  const view = useDatabase((s) => databaseSelectors.view(s, dbRef.viewId));
  const defs = useDefs(dbRef.collectionId);
  const config = useViewConfig(dbRef.viewId);
  if (view === undefined) return null;
  const values = rowValues(defs, config === undefined ? undefined : liveViewConfig(config, schemaOf(defs)));
  const icons: Record<Page, ReactNode> = { properties: <IconPage size={14} />, filter: <IconFilter size={14} />, sort: <IconSort size={14} />, group: <IconTable size={14} /> };
  return (
    <>
      <div className="menu-heading">View settings</div>
      <ViewNameInput key={view.config.id} view={view} />
      <LayoutPicker dbRef={dbRef} />
      {config?.type === "board" && <BoardLayoutSettings dbRef={dbRef} />}
      {config?.type === "calendar" && (
        <div className="menu-heading view-settings-row">
          Calendar by <span className="view-settings-value">{nameOf(defs, config.calendarBy) ?? "None"}</span>
        </div>
      )}
      <Menu>
        {(["properties", "filter", "sort", "group"] as const).map((p) => (
          <MenuItem key={p} onSelect={() => onOpen(p)}>
            {icons[p]} {PAGES[p]}
            {values[p] !== undefined && <span className="view-settings-value">{values[p]}</span>}
            <span className="menu-check">
              <IconChevronRight />
            </span>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => copyViewLink(view)}>
          <IconLink size={14} /> Copy link to view
        </MenuItem>
      </Menu>
    </>
  );
}
