// The Layout part of view settings: the layout choice, and a board's colour, preview, size and card layout options.
import type { ViewConfigParsed, ViewType } from "@tn/core/contracts";
import { CheckMark, ViewIcon } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { layoutDefaults } from "../../viewDefaults.ts";
import { useViewConfig } from "./hooks.ts";
import "./GroupMenu.css";

const LAYOUTS: ReadonlyArray<readonly [ViewType, string]> = [["table", "Table"], ["board", "Board"], ["calendar", "Calendar"], ["list", "List"]];

/** What a view gets when it first becomes a board; options it already has are kept. */
function boardDefaults(c: ViewConfigParsed): Pick<ViewConfigParsed, "cardPreview" | "colorColumns"> {
  return { cardPreview: c.cardPreview ?? { type: "page_content" }, colorColumns: c.colorColumns ?? true };
}

export function LayoutPicker({ dbRef }: { dbRef: DbRef }) {
  const config = useViewConfig(dbRef.viewId);
  const properties = useDatabase((s) => s.properties[dbRef.collectionId]);
  const pick = (type: ViewType) =>
    databaseActions.updateView(dbRef.viewId, (c) => {
      const needs = layoutDefaults(type, properties ?? []);
      const board = type === "board" && c.type !== "board" ? boardDefaults(c) : {};
      return { ...c, ...board, type, group: c.group ?? needs.group, calendarBy: c.calendarBy ?? needs.calendarBy };
    });
  return (
    <>
      <div className="menu-heading view-settings-row">
        Layout <span className="view-settings-value">{LAYOUTS.find(([type]) => type === config?.type)?.[1]}</span>
      </div>
      <div className="view-settings-layouts" role="group" aria-label="Layout">
        {LAYOUTS.map(([type, label]) => (
          <button key={type} type="button" className="view-settings-layout" aria-pressed={config?.type === type} onClick={() => pick(type)}>
            <ViewIcon type={type} size={18} /> {label}
          </button>
        ))}
      </div>
    </>
  );
}

const PREVIEWS = [
  { type: "none", label: "None" },
  { type: "page_cover", label: "Page cover" },
  { type: "page_content", label: "Page content" },
  { type: "property", label: "Files & media" },
] as const;
const SIZES = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]] as const;
const CARD_LAYOUTS = [["compact", "Compact"], ["default", "List"]] as const;

interface ChoiceProps<T extends string> {
  title: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onPick: (value: T) => void;
}

function Choice<T extends string>({ title, options, value, onPick }: ChoiceProps<T>) {
  return (
    <>
      <div className="menu-heading">{title}</div>
      <div className="view-settings-layouts" role="group" aria-label={title}>
        {options.map(([option, label]) => (
          <button key={option} type="button" className="view-settings-layout" aria-pressed={value === option} onClick={() => onPick(option)}>
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

export function BoardLayoutSettings({ dbRef }: { dbRef: DbRef }) {
  const config = useViewConfig(dbRef.viewId);
  const properties = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId));
  const fileProps = properties.filter((p) => p.type === "files");
  if (config === undefined || config === null) return null;
  const set = (patch: Partial<Pick<ViewConfigParsed, "colorColumns" | "cardPreview" | "cardSize" | "cardLayout">>) =>
    databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, ...patch }));
  const colored = config.colorColumns === true;
  const preview = config.cardPreview?.type ?? "none";
  const chosen = fileProps.find((p) => p.id === config.cardPreview?.propertyId) ?? fileProps[0];
  return (
    <div className="board-settings">
      <button type="button" role="switch" aria-checked={colored} className="group-row group-switch-row view-settings-switch" onClick={() => set({ colorColumns: !colored })}>
        <span>Color columns</span>
        <span className="group-switch" aria-hidden="true" />
      </button>
      <div className="menu-heading">Card preview</div>
      <div role="radiogroup" aria-label="Card preview">
        {PREVIEWS.map(({ type, label }) => {
          const unavailable = type === "property" && chosen === undefined;
          return (
            <button key={type} type="button" role="radio" aria-checked={preview === type} className="view-settings-choice" disabled={unavailable} onClick={() => set({ cardPreview: type === "property" && chosen !== undefined ? { type, propertyId: chosen.id } : { type } })}>
              {label}
              {unavailable && <span className="view-settings-value">Add a files property first</span>}
              {preview === type && <span className="menu-check"><CheckMark size={12} /></span>}
            </button>
          );
        })}
      </div>
      {preview === "property" && chosen !== undefined && (
        <Choice title="Files property" options={fileProps.map((p) => [p.id, p.name] as const)} value={chosen.id} onPick={(propertyId) => set({ cardPreview: { type: "property", propertyId } })} />
      )}
      <Choice title="Card size" options={SIZES} value={config.cardSize ?? "medium"} onPick={(cardSize) => set({ cardSize })} />
      <Choice title="Card layout" options={CARD_LAYOUTS} value={config.cardLayout ?? "default"} onPick={(cardLayout) => set({ cardLayout })} />
    </div>
  );
}
