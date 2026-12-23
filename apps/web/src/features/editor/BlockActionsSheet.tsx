// The block handle menu on a phone: a sheet, with "Turn into" and "Color" pushed as second levels.
import type { BlockTypeSelectItem } from "@blocknote/react";
import { useContext, useState } from "react";
import type { ReactElement } from "react";
import { Menu, MenuItem } from "../../common/ui/Menu.tsx";
import { Popover } from "../../common/ui/Popover.tsx";
import { copyBlockLink, duplicateAfterLast, targetBlocks } from "./BlockHandleMenu.tsx";
import { HostPageContext } from "./duplicateDatabases.ts";
import { openCalloutIcon } from "./blocks/callout/calloutIcon.ts";
import { turnIntoItems } from "./blockMenuParts.tsx";
import { ColorGrid, type ColorKind } from "./ColorGrid.tsx";
import { BlockMoveContext, moveBlockedReason } from "./moveBlocks.ts";
import type { EditorSchema } from "./schema.ts";
import { applyTurnInto } from "./turnInto.ts";
import "./BlockMove.css";

type Editor = EditorSchema["BlockNoteEditor"];
type Block = EditorSchema["Block"];

function update(editor: Editor, block: Block, change: Record<string, unknown>): void {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- BlockNote cannot relate a generic patch to its block union
  editor.updateBlock(block, change as EditorSchema["PartialBlock"]);
}

function propOf(block: Block, name: string): string | undefined {
  const value: unknown = Object.entries(block.props).find(([key]) => key === name)?.[1];
  return typeof value === "string" ? value : undefined;
}

/** The value the blocks that have `name` share: "" when they differ (no swatch is marked), null when none has it. */
function sharedProp(blocks: readonly Block[], name: string): string | null {
  const values = new Set(blocks.flatMap((block) => propOf(block, name) ?? []));
  return values.size > 1 ? "" : ([...values][0] ?? null);
}

/** One undo step; a block without the colour (a divider) is left alone. */
function recolor(editor: Editor, blocks: readonly Block[], props: Record<string, string>): void {
  editor.transact(() => {
    for (const block of blocks) {
      if (Object.keys(props).every((key) => key in block.props)) update(editor, block, { props });
    }
  });
}

function headerItems(editor: Editor, block: Block, done: () => void): ReactElement | null {
  if (block.type !== "table") return null;
  const toggle = (key: "headerRows" | "headerCols"): void => {
    done();
    // Read at toggle time: the write replaces the whole table, and cells may have changed since the sheet opened.
    const fresh = editor.getBlock(block.id);
    if (fresh?.type !== "table") return;
    update(editor, fresh, { content: { ...fresh.content, [key]: fresh.content[key] ? undefined : 1 } });
  };
  return (
    <>
      <MenuItem onSelect={() => toggle("headerRows")}>Header row</MenuItem>
      <MenuItem onSelect={() => toggle("headerCols")}>Header column</MenuItem>
    </>
  );
}

interface RowProps {
  block: Block;
  /** The blocks the sheet acts on; these rows are for a single one. */
  ids: readonly string[];
  done: () => void;
}

function IconItem({ editor, block, ids, done }: RowProps & { editor: Editor }): ReactElement | null {
  if (block.type !== "callout" || ids.length !== 1) return null;
  const edit = (): void => {
    // No editor focus: the keyboard would rise under the picker.
    done();
    openCalloutIcon(editor, block.id);
  };
  return <MenuItem onSelect={edit}>Edit icon</MenuItem>;
}

/** The "Turn into" rows of a phone sheet; the block's current type is marked. */
export function TurnIntoList({ editor, block, onPick }: { editor: Editor; block: Block; onPick: (item: BlockTypeSelectItem) => void }): ReactElement {
  const current: Record<string, unknown> = block.props;
  return (
    <Menu>
      {turnIntoItems(editor).map((item) => {
        const checked = item.type === block.type && Object.entries(item.props ?? {}).every(([key, value]) => (current[key] ?? false) === value);
        return (
          <MenuItem key={item.name} active={checked} onSelect={() => onPick(item)}>
            <item.icon size={20} />
            {item.name}
            {checked && <span aria-label="current">✓</span>}
          </MenuItem>
        );
      })}
    </Menu>
  );
}

export interface BlockActionsSheetProps {
  editor: Editor;
  anchor: HTMLElement;
  block: Block;
  /** The blocks selected when the sheet was asked for: the tap in the sheet may drop the selection. */
  ids?: readonly string[];
  /** Path of the page holding the editor, used for block links. */
  pagePath: string | undefined;
  onCommentBlock: ((blockId: string) => void) | undefined;
  onMove: (direction: "moveUp" | "moveDown") => void;
  onClose: () => void;
}

type Level = { kind: "turnInto" | "color"; anchor: HTMLElement } | null;

/** The blocks the sheet acts on, without those inside another of them. */
function sheetTargets(editor: Editor, block: Block, ids: readonly string[]): Block[] {
  if (ids.length < 2 || !ids.includes(block.id)) return targetBlocks(editor, block);
  const inside = (id: string): boolean => {
    const parent = editor.getParentBlock(id);
    return parent !== undefined && (ids.includes(parent.id) || inside(parent.id));
  };
  return ids.filter((id) => !inside(id)).flatMap((id) => editor.getBlock(id) ?? []);
}

function MoveItem({ blocked, onMove }: { blocked: string | undefined; onMove: () => void }): ReactElement {
  return (
    <MenuItem disabled={blocked !== undefined} onSelect={onMove}>
      Move to
      {blocked !== undefined && <span className="block-move__reason">{blocked}</span>}
    </MenuItem>
  );
}

/** These move the caret's block only, so a selection of several does not get them. */
function MoveUpDown({ ids, onMove }: { ids: readonly string[]; onMove: BlockActionsSheetProps["onMove"] }): ReactElement | null {
  if (ids.length > 1) return null;
  return (
    <>
      <MenuItem onSelect={() => onMove("moveUp")}>Move up</MenuItem>
      <MenuItem onSelect={() => onMove("moveDown")}>Move down</MenuItem>
    </>
  );
}

/** A selection of several blocks has no comment of its own. */
const commentFor = (ids: readonly string[], onComment: BlockActionsSheetProps["onCommentBlock"]) => (ids.length > 1 ? undefined : onComment);

const linkLabel = (ids: readonly string[]): string => (ids.length > 1 ? "Copy links to all" : "Copy link to block");

export function BlockActionsSheet({ editor, anchor, block, ids = [], pagePath, onCommentBlock, onMove, onClose }: BlockActionsSheetProps): ReactElement {
  const [level, setLevel] = useState<Level>(null);
  const move = useContext(BlockMoveContext);
  const pageId = useContext(HostPageContext);
  const targets = (): Block[] => sheetTargets(editor, block, ids);
  const moveIds = (): string[] => targets().map((b) => b.id);
  const blocked = move === undefined ? undefined : moveBlockedReason(editor, moveIds());
  const comment = commentFor(moveIds(), onCommentBlock);
  const run = (action: () => void): void => {
    onClose();
    editor.focus();
    action();
  };
  // Only text blocks can change type; a table or file would lose its content.
  const canTurn = Array.isArray(block.content);
  const text = sharedProp(targets(), "textColor");
  const background = sharedProp(targets(), "backgroundColor");
  const opener = (kind: "turnInto" | "color", label: string): ReactElement => (
    <button
      type="button"
      role="menuitem"
      className="menu-item block-actions__more"
      onClick={(event) => setLevel({ kind, anchor: event.currentTarget })}
    >
      {label}
    </button>
  );
  const pick = (kind: ColorKind, color: string): void => run(() => recolor(editor, targets(), { [`${kind}Color`]: color }));
  return (
    <Popover anchor={anchor} onClose={onClose} className="block-actions">
      <Menu>
        {canTurn && opener("turnInto", "Turn into")}
        {(text !== null || background !== null) && opener("color", "Color")}
        <IconItem editor={editor} block={block} ids={moveIds()} done={onClose} />
        <MoveUpDown ids={moveIds()} onMove={(direction) => run(() => onMove(direction))} />
        <MenuItem onSelect={() => run(() => copyBlockLink(pagePath, ...moveIds()))}>{linkLabel(moveIds())}</MenuItem>
        <MenuItem onSelect={() => run(() => duplicateAfterLast(editor, targets(), pageId))}>Duplicate</MenuItem>
        {move !== undefined && (
          <MoveItem
            blocked={blocked}
            onMove={() => {
              // No editor focus: the keyboard would rise under the picker.
              onClose();
              move(editor, moveIds());
            }}
          />
        )}
        {comment !== undefined && (
          <MenuItem
            onSelect={() => {
              onClose();
              comment(block.id);
            }}
          >
            Comment
          </MenuItem>
        )}
        {headerItems(editor, block, onClose)}
        <MenuItem danger onSelect={() => run(() => void editor.removeBlocks(targets()))}>
          Delete
        </MenuItem>
      </Menu>
      {level !== null && (
        <Popover anchor={level.anchor} onClose={() => setLevel(null)}>
          {level.kind === "color" ? (
            <ColorGrid text={text ?? "default"} background={background ?? "default"} onPick={pick} />
          ) : (
            <TurnIntoList
              editor={editor}
              block={block}
              onPick={(item) => run(() => applyTurnInto(editor, targets(), item))}
            />
          )}
        </Popover>
      )}
    </Popover>
  );
}
