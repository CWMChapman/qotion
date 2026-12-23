// Cmd/Ctrl+/ : Notion's searchable block menu, for the blocks under the caret or selection.
import { SuggestionMenu } from "@blocknote/core/extensions";
import { useBlockNoteEditor } from "@blocknote/react";
import { TextSelection } from "prosemirror-state";
import { useContext, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { BlockCommand } from "./blockCommands.ts";
import { openCalloutIcon } from "./blocks/callout/calloutIcon.ts";
import { Panel, type Opened } from "./BlockCommandPanel.tsx";
import { copyBlockLink, duplicateAfterLast } from "./BlockHandleMenu.tsx";
import { HostPageContext } from "./duplicateDatabases.ts";
import { isBlockMenuKey } from "./blockMenuParts.tsx";
import { startComment, type CommentTargets } from "./comments/startComment.ts";
import { BlockMoveContext, isMoveKey } from "./moveBlocks.ts";
import { editorSchema } from "./schema.ts";
import { applyTurnInto, asOneStep, selectedBlocks } from "./turnInto.ts";
import type { AnchorPoint } from "../../common/ui/Popover.tsx";
import "./BlockCommandMenu.css";

type Editor = typeof editorSchema.BlockNoteEditor;

function caretPoint(editor: Editor, id: string): AnchorPoint {
  const { selection } = editor.prosemirrorState;
  const caret = editor.prosemirrorView.coordsAtPos(selection.head);
  const block = editor.domElement?.querySelector(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"] .bn-block-content`);
  // At the caret; a selected block (image, database, table cells) has none, so there the block's edge.
  const x = selection instanceof TextSelection ? caret.left : (block?.getBoundingClientRect().left ?? caret.left);
  // The whole caret line, so the menu opens below or above it and never over it.
  return { x, y: caret.top, height: caret.bottom - caret.top };
}

function openAt(editor: Editor): Opened {
  const picked = selectedBlocks(editor).map((block) => block.id);
  const ids = picked.length > 0 ? picked : [editor.getTextCursorPosition().block.id];
  return { ids, point: caretPoint(editor, ids[0] ?? "") };
}

interface Run {
  editor: Editor;
  /** The blocks the menu was opened for. */
  ids: string[];
  comments: BlockCommandMenuProps;
  move: ((editor: Editor, ids: readonly string[]) => void) | undefined;
  /** The page the editor shows. */
  pageId: string | undefined;
}

/** The blocks of `ids` that are not inside another of them: a parent takes its children along. */
function topBlocks(editor: Editor, ids: readonly string[]) {
  const wanted = new Set(ids);
  const inside = (id: string): boolean => {
    const parent = editor.getParentBlock(id);
    return parent !== undefined && (wanted.has(parent.id) || inside(parent.id));
  };
  return ids.filter((id) => !inside(id)).flatMap((id) => editor.getBlock(id) ?? []);
}

function perform({ editor, ids, comments, move, pageId }: Run, { action }: BlockCommand): void {
  // The composer takes the focus itself.
  if (action.kind === "comment") return startComment(editor, comments);
  editor.focus();
  if (action.kind === "moveTo") return move?.(editor, ids);
  if (action.kind === "turn") return void applyTurnInto(editor, ids.map((id) => ({ id })), action);
  const [first] = ids;
  if (first === undefined) return;
  if (action.kind === "editIcon") return openCalloutIcon(editor, first);
  if (action.kind === "link") return copyBlockLink(comments.pagePath, ...ids);
  asOneStep(editor, () => {
    if (action.kind === "duplicate") duplicateAfterLast(editor, topBlocks(editor, ids), pageId);
    else if (action.kind === "delete") editor.removeBlocks(topBlocks(editor, ids));
    else if (action.kind === "color") {
      editor.transact(() => {
        for (const id of ids) {
          const target = editor.getBlock(id);
          if (target === undefined || !(action.prop in target.props)) continue;
          // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- BlockNote cannot relate a computed prop to its block union
          editor.updateBlock(id, { props: { [action.prop]: action.value } } as Parameters<Editor["updateBlock"]>[1]);
        }
      });
    }
  });
}

export type BlockCommandMenuProps = CommentTargets & { pagePath: string | undefined };

/** Must render inside BlockNoteView. */
export function BlockCommandMenu({ onCommentBlock, onCommentRange, pagePath }: BlockCommandMenuProps): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const [opened, setOpened] = useState<Opened | null>(null);
  const move = useContext(BlockMoveContext);
  const pageId = useContext(HostPageContext);

  useEffect(() => {
    if (opened !== null) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      // With a selection, Move to is about those blocks; with a bare caret the page's own shortcut moves the page.
      const selecting = !editor.prosemirrorState.selection.empty;
      if (move !== undefined && isMoveKey(event) && selecting && editor.isEditable && event.target === editor.prosemirrorView.dom) {
        event.preventDefault();
        move(editor, selectedBlocks(editor).map((block) => block.id));
        return;
      }
      // Only the body's own text: not the title, a database cell or another editor.
      if (!isBlockMenuKey(event) || !editor.isEditable || event.target !== editor.prosemirrorView.dom) return;
      event.preventDefault();
      const suggestions = editor.getExtension(SuggestionMenu);
      if (suggestions?.shown() === true) suggestions.closeMenu();
      setOpened(openAt(editor));
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor, opened, move]);

  // A peer may remove a block the menu is for.
  useEffect(() => {
    if (opened === null) return undefined;
    return editor.onChange(() => {
      if (!editor.isEditable || opened.ids.some((id) => editor.getBlock(id) === undefined)) setOpened(null);
    });
  }, [editor, opened]);

  if (opened === null) return null;
  const close = (refocus: boolean): void => {
    setOpened(null);
    if (refocus) editor.focus();
  };
  const run = (command: BlockCommand): void => {
    setOpened(null);
    perform({ editor, ids: opened.ids, comments: { onCommentBlock, onCommentRange, pagePath }, move, pageId }, command);
  };
  return <Panel editor={editor} opened={opened} canComment={onCommentBlock !== undefined} onRun={run} onClose={close} />;
}
