// The drag-handle menu of a block (Notion order) and the Cmd/Ctrl+D duplicate shortcut.
import { SideMenuExtension } from "@blocknote/core/extensions";
import {
  DragHandleMenu,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  useBlockNoteEditor,
  useComponentsContext,
  useExtensionState,
} from "@blocknote/react";
import { Menu } from "@mantine/core";
import { useContext, useEffect } from "react";
import type { FC, ReactElement, ReactNode } from "react";
import { copyLinkWithToast } from "../../common/clipboard/copyText.ts";
import { toastStore } from "../../common/ui/toast.ts";
import { IconArrowRight } from "../../common/ui/index.ts";
import {
  COMMENT_HINT,
  ColorItem,
  DUPLICATE_HINT,
  Icon,
  isDuplicateKey,
  Label,
  TurnIntoItem,
  useBlockTint,
  type IconName,
} from "./blockMenuParts.tsx";
import { openCalloutIcon } from "./blocks/callout/calloutIcon.ts";
import { holdsDatabase, HostPageContext, withCopiedDatabases } from "./duplicateDatabases.ts";
import { BlockMoveContext, isMoveKey, MOVE_HINT, moveBlockedReason } from "./moveBlocks.ts";
import { editorSchema, type EditorSchema } from "./schema.ts";
import "./components/CollabChrome.css";

type Editor = EditorSchema["BlockNoteEditor"];
type Block = EditorSchema["Block"];

function withoutIds({ type, props, content, children }: Block): EditorSchema["PartialBlock"] {
  const copy: Record<string, unknown> = { type, props, content, children: children.map(withoutIds) };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a Block minus its ids is a PartialBlock; TS cannot relate the two unions
  return copy as EditorSchema["PartialBlock"];
}

/** The selected blocks when `block` is one of them, else just `block`. */
export function targetBlocks(editor: Editor, block: Block): Block[] {
  const selected = editor.getSelection()?.blocks;
  return selected?.some((b) => b.id === block.id) ? selected : [block];
}

export function duplicateBlocks(editor: Editor, block: Block, pageId: string | undefined): void {
  duplicateAfterLast(editor, targetBlocks(editor, block), pageId);
}

/** Copies of `blocks`, in order, after the last of them. A database block gets a copy of its database. */
export function duplicateAfterLast(editor: Editor, blocks: Block[], pageId: string | undefined): void {
  if (!blocks.some(holdsDatabase)) {
    insertCopies(editor, blocks, blocks.at(-1)?.id);
    return;
  }
  // Without the host page an own database cannot be told from a linked one: refuse rather than share it.
  if (pageId === undefined) {
    toastStore.show({ message: "Couldn’t duplicate the database." });
    return;
  }
  void withCopiedDatabases(pageId, blocks).then((copies) => {
    const inserted = copies === null ? [] : insertCopies(editor, copies, blocks.at(-1)?.id);
    if (inserted.length === 0) return;
    // Removing the copies sends the copied database to Trash, as deleting any inline database does.
    toastStore.show({ message: "Duplicated.", action: { label: "Undo", onAction: () => removeExisting(editor, inserted) } });
  });
}

/** The copies may be gone already (Cmd+Z, a delete), and removeBlocks throws on a missing id. */
function removeExisting(editor: Editor, blocks: Block[]): void {
  const left = blocks.filter((b) => editor.getBlock(b.id) !== undefined);
  if (left.length > 0) editor.removeBlocks(left);
}

function insertCopies(editor: Editor, blocks: Block[], afterId: string | undefined): Block[] {
  // The original may be gone by the time a database has been copied.
  if (afterId === undefined || editor.getBlock(afterId) === undefined || blocks.length === 0) return [];
  const inserted = editor.insertBlocks(blocks.map(withoutIds), afterId, "after");
  const [copy] = inserted;
  if (copy?.content !== undefined && Array.isArray(copy.content)) editor.setTextCursorPosition(copy, "end");
  return inserted;
}

/** Cmd+D (Ctrl+D) duplicates the block under the caret. Must render inside BlockNoteView. */
export function DuplicateShortcut(): null {
  const editor = useBlockNoteEditor(editorSchema);
  const pageId = useContext(HostPageContext);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isDuplicateKey(event) || !editor.isEditable) return;
      if (!(event.target instanceof Node) || !editor.domElement?.contains(event.target)) return;
      event.preventDefault();
      duplicateBlocks(editor, editor.getTextCursorPosition().block, pageId);
    };
    // Capture: runs before the page's own Cmd+D (duplicate page), which skips a prevented event.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor, pageId]);
  return null;
}

export interface BlockHandleMenuOptions {
  onCommentBlock: ((blockId: string) => void) | undefined;
  /** Path of the page holding the editor, used for block links; the current path when unknown. */
  pagePath: string | undefined;
}

/** Copies the link of each block, one per line. */
export function copyBlockLink(pagePath: string | undefined, ...blockIds: string[]): void {
  const url = `${window.location.origin}${pagePath ?? window.location.pathname}`;
  void copyLinkWithToast(blockIds.map((id) => `${url}#block-${id}`).join("\n"));
}

/**
 * Runs `then` as soon as the handle menu leaves the DOM. Not a timer: the browser runs a waiting keystroke before
 * one, and it would be typed into nothing. Call it while a key is being handled: if the next key or press finds
 * the menu still open, that key did not close it, and a later close is not its business. `giveUp` runs instead of
 * `then` when the wait ends that way, or after 500 ms.
 */
export function whenMenuCloses(then: () => void, giveUp?: () => void): void {
  const done = new AbortController();
  const observer = new MutationObserver(() => {
    if (document.querySelector(".bn-drag-handle-menu")) return;
    stop();
    then();
  });
  const stop = (): void => {
    observer.disconnect();
    done.abort();
  };
  const abandon = (): void => {
    if (done.signal.aborted) return;
    stop();
    giveUp?.();
  };
  observer.observe(document.body, { childList: true, subtree: true });
  // Added during the current dispatch on window, so they do not see the current key.
  for (const type of ["keydown", "pointerdown"]) window.addEventListener(type, abandon, { capture: true, signal: done.signal });
  window.setTimeout(abandon, 500);
}

/** Closes the handle menu as a click elsewhere does. */
function closeMenu(): void {
  document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
}

/** After a pick that edited blocks, the menu leaves the focus on <body>: give the caret back to one of them. */
function refocusWhenClosed(editor: Editor, ids: readonly string[]): void {
  whenMenuCloses(() => {
    editor.focus();
    if (ids.includes(editor.getTextCursorPosition().block.id)) return;
    const last = editor.getBlock(ids.at(-1) ?? "");
    if (last !== undefined && Array.isArray(last.content)) editor.setTextCursorPosition(last, "end");
  });
}

/**
 * "Move to" from the menu: once it has gone the editor takes the focus, so the picker has somewhere to return it
 * on Escape (on <body>, Cmd+Z would be the browser's own undo of the page's text). A menu that is slow to go, or a
 * key or press before it has, must not swallow the pick: the picker opens anyway.
 */
function pickMove(editor: Editor, ids: readonly string[], move: (editor: Editor, ids: readonly string[]) => void): void {
  const open = (): void => {
    editor.focus();
    const last = editor.getBlock(ids.at(-1) ?? "");
    if (!ids.includes(editor.getTextCursorPosition().block.id) && last !== undefined && Array.isArray(last.content)) {
      editor.setTextCursorPosition(last, "end");
    }
    move(editor, ids);
  };
  whenMenuCloses(open, open);
}

/** A selection of several blocks copies all their links, and has no comment of its own. */
function forSelection(ids: readonly string[], onComment: BlockHandleMenuOptions["onCommentBlock"]) {
  return ids.length > 1 ? { linkText: "Copy links to all", comment: undefined } : { linkText: "Copy link to block", comment: onComment };
}

function MenuItems({ onCommentBlock, pagePath }: BlockHandleMenuOptions): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const Components = useComponentsContext();
  const hovered = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.block });
  const block = hovered === undefined ? undefined : editor.getBlock(hovered.id);
  const remove = (target: Block): void => void editor.removeBlocks(targetBlocks(editor, target));

  const move = useContext(BlockMoveContext);
  const pageId = useContext(HostPageContext);
  const idsOf = (target: Block): string[] => targetBlocks(editor, target).map((b) => b.id);

  useBlockTint(editor, block?.id);

  // BlockNote's colour swatches have no hook of ours: watch for a press on one.
  useEffect(() => {
    if (block === undefined) return undefined;
    const onClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Element) || !event.target.closest(".bn-color-picker-dropdown")) return;
      refocusWhenClosed(editor, idsOf(block));
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  });

  // Shortcuts shown in the menu also work while it has the focus.
  useEffect(() => {
    if (block === undefined) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        // The menu does not return focus itself; once it has handled the key, put the caret back in its block.
        whenMenuCloses(() => {
          if (editor.getBlock(block.id) === undefined) return;
          editor.focus();
          editor.setTextCursorPosition(block.id, "end");
        });
        // Right after opening, the focus is not in the menu yet and the menu would miss the key.
        if (!(event.target instanceof Element && event.target.closest('[role="menu"]'))) closeMenu();
        return;
      }
      if (move !== undefined && isMoveKey(event)) {
        event.preventDefault();
        // The picker takes over.
        closeMenu();
        move(editor, idsOf(block));
        return;
      }
      const isDelete = event.key === "Delete";
      if (!isDelete && !isDuplicateKey(event)) return;
      if (event.target instanceof Node && editor.domElement?.contains(event.target)) return;
      event.preventDefault();
      if (isDelete) remove(block);
      else duplicateBlocks(editor, block, pageId);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  if (!Components || block === undefined) return null;
  const { Item } = Components.Generic.Menu;
  const item = ({ icon, text, hint }: { icon: IconName; text: string; hint?: string }, onClick: () => void): ReactNode => (
    <Item className="bn-menu-item" icon={<Icon name={icon} />} onClick={onClick}>
      <Label text={text} hint={hint} />
    </Item>
  );
  const blocked = move === undefined ? undefined : moveBlockedReason(editor, idsOf(block));
  const { linkText, comment } = forSelection(idsOf(block), onCommentBlock);
  // The callout's own rows act on one block, so they are left out for a selection.
  const loneCallout = block.type === "callout" && idsOf(block).length === 1;
  return (
    <>
      {loneCallout && <div className="menu-heading">Callout</div>}
      <TurnIntoItem editor={editor} block={block} targets={targetBlocks(editor, block)} onTurned={() => refocusWhenClosed(editor, idsOf(block))} />
      <ColorItem />
      {loneCallout && item({ icon: "smile", text: "Edit icon" }, () => whenMenuCloses(() => openCalloutIcon(editor, block.id)))}
      {item({ icon: "link", text: linkText }, () => copyBlockLink(pagePath, ...idsOf(block)))}
      {item({ icon: "duplicate", text: "Duplicate", hint: DUPLICATE_HINT }, () => duplicateBlocks(editor, block, pageId))}
      {move === undefined ? null : (
        <Menu.Item className="bn-menu-item" leftSection={<IconArrowRight size={16} />} disabled={blocked !== undefined} onClick={() => pickMove(editor, idsOf(block), move)}>
          <Label text="Move to" hint={blocked ?? MOVE_HINT} />
        </Menu.Item>
      )}
      {item({ icon: "remove", text: "Delete", hint: "Del" }, () => remove(block))}
      {comment === undefined ? null : item({ icon: "comment", text: "Comment", hint: COMMENT_HINT }, () => comment(block.id))}
      <TableRowHeaderItem>Header row</TableRowHeaderItem>
      <TableColumnHeaderItem>Header column</TableColumnHeaderItem>
    </>
  );
}

/** Pass the result to the side menu's drag handle. */
export function blockHandleMenu(options: BlockHandleMenuOptions): FC<{ children?: ReactNode }> {
  const BlockHandleMenu: FC = () => (
    <DragHandleMenu>
      <MenuItems {...options} />
    </DragHandleMenu>
  );
  return BlockHandleMenu;
}
