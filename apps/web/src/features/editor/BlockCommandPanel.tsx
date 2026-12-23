// The open Cmd/Ctrl+/ menu: search field, rows, submenus and its keys (BlockCommandMenu.tsx opens and runs it).
import { useContext, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Popover, type AnchorPoint } from "../../common/ui/Popover.tsx";
import {
  availableCommands,
  currentTurn,
  filterCommands,
  type BlockCommand,
  type CommandContext,
} from "./blockCommands.ts";
import { RowList, type Row, type SubKind } from "./BlockCommandList.tsx";
import { isBlockMenuKey, isCommentKey, isDuplicateKey, useBlockTint } from "./blockMenuParts.tsx";
import { BlockMoveContext, isMoveKey, moveBlockedReason } from "./moveBlocks.ts";
import type { editorSchema } from "./schema.ts";

type Editor = typeof editorSchema.BlockNoteEditor;

export interface Opened {
  ids: string[];
  point: AnchorPoint;
}

const WIDTH = 240;
const OTHER_NAMES: Record<string, string> = { table: "Table", image: "Image", file: "File", divider: "Divider", databaseView: "Database" };
function describeTargets(editor: Editor, ids: readonly string[], offers: Pick<CommandContext, "canComment" | "canMove">) {
  const blocks = ids.map((id) => editor.getBlock(id)).filter((block) => block !== undefined);
  const turns = new Set(blocks.map((block) => currentTurn(block)?.id));
  const colored = (prop: string) => blocks.map((block) => Object.entries(block.props).find(([key]) => key === prop)?.[1]);
  const shared = (values: unknown[]) => (new Set(values).size === 1 ? values[0] : undefined);
  const [first] = blocks;
  const context: CommandContext = {
    canTurn: blocks.some((block) => Array.isArray(block.content)),
    canColor: blocks.some((block) => "textColor" in block.props),
    canEditIcon: blocks.length === 1 && first?.type === "callout",
    ...offers,
    several: blocks.length > 1,
  };
  return {
    context,
    title: blocks.length > 1 ? `${blocks.length} blocks` : first && (currentTurn(first)?.label ?? OTHER_NAMES[first.type] ?? "Block"),
    turn: turns.size === 1 ? [...turns][0] : undefined,
    textColor: shared(colored("textColor")),
    backgroundColor: shared(colored("backgroundColor")),
  };
}

function rootRows(commands: BlockCommand[]): Row[] {
  const subs: Row[] = [];
  if (commands.some((c) => c.section === "turn")) subs.push({ kind: "sub", sub: "turn", label: "Turn into", icon: "turnInto" });
  if (commands.some((c) => c.section === "text")) subs.push({ kind: "sub", sub: "color", label: "Color", icon: "color" });
  const rest = commands.filter((c) => c.section === "action" || c.section === "comment");
  return [...subs, ...rest.map((command): Row => ({ kind: "command", command }))];
}

function subCommands(commands: BlockCommand[], sub: SubKind): BlockCommand[] {
  return commands.filter((c) => (sub === "turn" ? c.section === "turn" : c.section === "text" || c.section === "background"));
}

/** What the menu's blocks share, and why "Move to" is off for them, if it is. */
function useTargets(editor: Editor, { ids }: Opened, { canComment, onRun }: Pick<PanelProps, "canComment" | "onRun">) {
  const canMove = useContext(BlockMoveContext) !== undefined;
  const targets = describeTargets(editor, ids, { canComment, canMove });
  const blocked = canMove ? moveBlockedReason(editor, ids) : undefined;
  // A row that is off ("Move to") stays off from the keyboard too.
  const run = (command: BlockCommand): void => {
    if (command.id !== "moveTo" || blocked === undefined) onRun(command);
  };
  return { targets, blocked, run };
}

interface Sub {
  kind: SubKind;
  point: AnchorPoint;
  /** The keyboard's row in the submenu; null while the keyboard is still in the main menu. */
  active: number | null;
}

function subAt(kind: SubKind, row: HTMLElement, active: number | null): Sub {
  const box = (row.closest(".popover") ?? row).getBoundingClientRect();
  const x = box.right + WIDTH + 8 > window.innerWidth ? box.left - WIDTH : box.right;
  return { kind, point: { x, y: row.getBoundingClientRect().top - 10 }, active };
}

interface PanelProps {
  editor: Editor;
  opened: Opened;
  canComment: boolean;
  onRun: (command: BlockCommand) => void;
  /** `refocus`: back to the caret (Escape, Cmd+/), as opposed to a click elsewhere. */
  onClose: (refocus: boolean) => void;
}

const step = (at: number, by: number, count: number): number => (count === 0 ? 0 : (at + by + count) % count);

export function Panel({ editor, opened, canComment, onRun, onClose }: PanelProps): ReactElement {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [sub, setSub] = useState<Sub | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { targets, blocked, run } = useTargets(editor, opened, { canComment, onRun });
  const commands = availableCommands(targets.context);
  const searching = query.trim() !== "";
  const rows: Row[] = searching ? filterCommands(commands, query).map((command) => ({ kind: "command", command })) : rootRows(commands);
  const subRows: Row[] = sub === null ? [] : subCommands(commands, sub.kind).map((command) => ({ kind: "command", command }));

  useBlockTint(editor, opened.ids);
  useEffect(() => input.current?.focus({ preventScroll: true }), []);

  const rowElement = (): HTMLElement | null => document.querySelector(".block-commands .menu-item.active");
  const pick = (row: Row, element: HTMLElement): void => {
    if (row.kind === "command") run(row.command);
    else setSub(subAt(row.sub, element, 0));
  };
  /** Right opens a submenu, Left leaves it; both belong to the text field while searching. */
  const side = (key: string): boolean => {
    if (searching) return false;
    if (key === "ArrowLeft" && sub !== null) setSub(null);
    else if (key === "ArrowRight") {
      const row = rows[active];
      const element = rowElement();
      if (row?.kind !== "sub" || element === null) return false;
      setSub(subAt(row.sub, element, 0));
    } else return false;
    return true;
  };
  const move = (by: number): void => {
    if (sub !== null && sub.active !== null) setSub({ ...sub, active: step(sub.active, by, subRows.length) });
    else {
      setSub(null);
      setActive(step(active, by, rows.length));
    }
  };
  const enter = (): void => {
    const inSub = sub !== null && sub.active !== null;
    const row = inSub ? subRows[sub.active ?? 0] : rows[active];
    const element = rowElement();
    if (row !== undefined && element !== null) pick(row, element);
  };
  const shortcut = (event: KeyboardEvent): BlockCommand | undefined => {
    const atEnd = input.current === null || input.current.selectionStart === query.length;
    const mod = isDuplicateKey(event) ? "duplicate" : isCommentKey(event) ? "comment" : isMoveKey(event) ? "moveTo" : null;
    const kind = mod ?? (event.key === "Delete" && atEnd ? "delete" : null);
    return commands.find((command) => command.id === kind);
  };
  const handle = (event: KeyboardEvent): boolean => {
    if (event.key === "Escape" || isBlockMenuKey(event)) onClose(true);
    else if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "Enter") enter();
    else if (!side(event.key)) {
      const command = shortcut(event);
      if (command === undefined) return false;
      run(command);
    }
    return true;
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Enter that confirms an input method's composition is not a pick.
      if (event.isComposing || !handle(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  const inSub = sub !== null && sub.active !== null;
  return (
    // A new point object each render: the menu is placed again as the search changes its height.
    <Popover anchor={null} point={{ ...opened.point }} onClose={() => onClose(false)} width={WIDTH} className="block-commands">
      <input
        ref={input}
        className="block-commands__search"
        aria-label="Search actions"
        // Only a shortcut opens this menu, so on a phone the field keeps the focus: no on-screen keyboard rises.
        data-hardware-keyboard
        placeholder="Search actions…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setSub(null);
        }}
      />
      {!searching && <div className="menu-heading">{targets.title}</div>}
      {rows.length > 0 && (
        <RowList
          label="Block actions"
          rows={rows}
          active={inSub ? null : active}
          short={false}
          targets={targets}
          openSub={sub?.kind ?? null}
          blocked={blocked}
          onPick={pick}
          onPoint={(index, element) => {
            const row = rows[index];
            setActive(index);
            if (row?.kind !== "sub") setSub(null);
            else if (sub?.kind !== row.sub) setSub(subAt(row.sub, element, null));
          }}
        />
      )}
      {sub !== null && (
        <Popover anchor={null} point={sub.point} onClose={() => onClose(false)} width={WIDTH} className="block-commands">
          <RowList
            label={sub.kind === "turn" ? "Turn into" : "Color"}
            rows={subRows}
            active={sub.active}
            short
            targets={targets}
            openSub={null}
            onPick={pick}
            onPoint={(index) => setSub({ ...sub, active: index })}
          />
        </Popover>
      )}
    </Popover>
  );
}
