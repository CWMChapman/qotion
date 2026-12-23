// The rows of the Cmd/Ctrl+/ menu (BlockCommandPanel.tsx holds its state and keys).
import { Fragment } from "react";
import type { ReactElement } from "react";
import { IconArrowRight } from "../../common/ui/index.ts";
import { SECTION_TITLES, type BlockCommand } from "./blockCommands.ts";
import { COMMENT_HINT, DUPLICATE_HINT, Icon, type IconName } from "./blockMenuParts.tsx";
import { MOVE_HINT } from "./moveBlocks.ts";
import "./BlockMove.css";

export type SubKind = "turn" | "color";

/** What the target blocks share, for the check marks. */
export interface Targets {
  turn: string | undefined;
  textColor: unknown;
  backgroundColor: unknown;
}

const HINTS: Partial<Record<string, string>> = { duplicate: DUPLICATE_HINT, moveTo: MOVE_HINT, delete: "Del", comment: COMMENT_HINT };
const ICON_OF: Partial<Record<string, IconName | "move">> = { editIcon: "smile", link: "link", duplicate: "duplicate", moveTo: "move", delete: "remove", comment: "comment" };

function isChecked({ action, id }: BlockCommand, targets: Targets): boolean {
  if (action.kind === "turn") return targets.turn === id;
  return action.kind === "color" && targets[action.prop] === action.value;
}

/** What a row of the open menu stands for: a command, or the way into a submenu. */
export type Row = { kind: "command"; command: BlockCommand } | { kind: "sub"; sub: SubKind; label: string; icon: IconName };

const groupOf = (row: Row): string => (row.kind === "sub" ? "sub" : row.command.section);

/** Keeps the keyboard's row in sight in a menu that scrolls. */
function reveal(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: "nearest" });
}

interface RowListProps {
  rows: Row[];
  active: number | null;
  /** Submenus show short names under their headings, the search list full names. */
  short: boolean;
  targets: Targets;
  openSub: SubKind | null;
  /** Why "Move to" is off, if it is. */
  blocked?: string | undefined;
  onPoint: (index: number, element: HTMLElement) => void;
  onPick: (row: Row, element: HTMLElement) => void;
  label: string;
}

/** How one row looks: a submenu opener, a plain action, or a choice with a check mark. */
interface RowView {
  text: string;
  icon: IconName | "move" | undefined;
  hint: string | undefined;
  /** Undefined for rows that are not a choice. */
  checked: boolean | undefined;
  /** Whether its submenu is open; undefined for rows without one. */
  expanded: boolean | undefined;
  /** Why it cannot be picked now. */
  disabled: string | undefined;
}

function viewOf(row: Row, { short, targets, openSub, blocked }: Pick<RowListProps, "short" | "targets" | "openSub" | "blocked">): RowView {
  if (row.kind === "sub") return { text: row.label, icon: row.icon, hint: "›", checked: undefined, expanded: openSub === row.sub, disabled: undefined };
  const { command } = row;
  const choice = command.action.kind === "turn" || command.action.kind === "color";
  return {
    text: short ? command.short : command.label,
    icon: ICON_OF[command.id],
    hint: (command.id === "moveTo" ? blocked : undefined) ?? HINTS[command.id],
    checked: choice ? isChecked(command, targets) : undefined,
    expanded: undefined,
    disabled: command.id === "moveTo" ? blocked : undefined,
  };
}

interface RowButtonProps {
  view: RowView;
  active: boolean;
  onPoint: (element: HTMLElement) => void;
  onPick: (element: HTMLElement) => void;
}

function RowButton({ view: { text, icon, hint, checked, expanded, disabled }, active, onPoint, onPick }: RowButtonProps): ReactElement {
  return (
    <button
      type="button"
      ref={active ? reveal : undefined}
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      aria-haspopup={expanded === undefined ? undefined : "menu"}
      aria-expanded={expanded}
      aria-disabled={disabled === undefined ? undefined : true}
      className={active ? "menu-item active block-commands__item" : "menu-item block-commands__item"}
      // The search field keeps the focus, and with it the arrow keys.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={(event) => onPoint(event.currentTarget)}
      onClick={(event) => {
        if (disabled === undefined) onPick(event.currentTarget);
      }}
    >
      {icon === "move" ? <IconArrowRight size={16} /> : icon !== undefined && <Icon name={icon} />}
      <span className="block-commands__name">{text}</span>
      {checked === true && <span aria-hidden="true">✓</span>}
      {hint !== undefined && (
        <kbd className="block-menu__shortcut" aria-hidden="true">
          {hint}
        </kbd>
      )}
    </button>
  );
}

export function RowList({ rows, active, short, targets, openSub, blocked, onPoint, onPick, label }: RowListProps): ReactElement {
  return (
    <div className="menu" role="menu" aria-label={label}>
      {rows.map((row, index) => {
        const previous = rows[index - 1];
        const starts = previous === undefined || groupOf(previous) !== groupOf(row);
        const heading = starts && row.kind === "command" ? SECTION_TITLES[row.command.section] : undefined;
        return (
          <Fragment key={row.kind === "sub" ? row.sub : row.command.id}>
            {heading !== undefined && <div className="menu-heading">{heading}</div>}
            {starts && heading === undefined && index > 0 && <div className="menu-sep" role="separator" />}
            <RowButton
              view={viewOf(row, { short, targets, openSub, blocked })}
              active={index === active}
              onPoint={(element) => onPoint(index, element)}
              onPick={(element) => onPick(row, element)}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
