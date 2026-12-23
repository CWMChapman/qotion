// The touch keyboard bar: replaces the margin side menu and the floating selection toolbar on narrow screens.
import { SuggestionMenu } from "@blocknote/core/extensions";
import { useBlockNoteEditor, useEditorState } from "@blocknote/react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import { Popover } from "../../common/ui/Popover.tsx";
import { BlockActionsSheet, TurnIntoList } from "./BlockActionsSheet.tsx";
import { ColorGrid, type ColorKind } from "./ColorGrid.tsx";
import type { InlineAnchor } from "./comments/anchors/resolve.ts";
import { startComment, type CommentTargets } from "./comments/startComment.ts";
import { setColorRange } from "./colorRange.ts";
import { anchorRange, setLinkRange, trackRange, type TrackedRange } from "./linkRange.ts";
import { LinkForm } from "./LinkForm.tsx";
import { LinkSheet } from "./LinkSheet.tsx";
import { barActions, type BarAction, type BarActionId, type TextStyle } from "./mobileBarActions.ts";
import { editorSchema } from "./schema.ts";
import { applyTurnInto, selectedBlocks } from "./turnInto.ts";
import { useLinkTap } from "./useLinkTap.ts";
import { useKeepTouchSelection, useLastRange } from "./useTouchSelection.ts";
import "./EditorMobile.css";
import "./MobileEditorBar.css";

type Editor = typeof editorSchema.BlockNoteEditor;

/** True while the caret is in the editor's own content. */
function useEditorFocus(editor: Editor): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    // After the focus has settled: moving between blocks blurs and refocuses in one task.
    const check = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setFocused(editor.domElement?.contains(document.activeElement) === true), 0);
    };
    check();
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", check);
    };
  }, [editor]);
  return focused;
}

const STRUCTURAL: ReadonlySet<BarActionId> = new Set(["outdent", "indent", "moveUp", "moveDown", "delete"]);

type Command = Exclude<BarActionId, TextStyle | "link" | "comment" | "turnInto">;

/** The bar's own buttons, which open a sheet. */
type SheetId = "color" | "more" | "turnInto";
type Block = typeof editorSchema.Block;
interface SelectionColorsProps {
  editor: Editor;
  anchor: HTMLElement;
  range: TrackedRange;
  onClose: () => void;
}

const COMMANDS: Record<Command, (editor: Editor) => void> = {
  insert: (editor) => editor.getExtension(SuggestionMenu)?.openSuggestionMenu("/"),
  mention: (editor) => editor.getExtension(SuggestionMenu)?.openSuggestionMenu("@"),
  outdent: (editor) => editor.unnestBlock(),
  indent: (editor) => editor.nestBlock(),
  undo: (editor) => void editor.undo(),
  redo: (editor) => void editor.redo(),
  moveUp: (editor) => editor.moveBlocksUp(),
  moveDown: (editor) => editor.moveBlocksDown(),
  delete: (editor) => void editor.removeBlocks([editor.getTextCursorPosition().block]),
};

function isCommand(id: BarActionId): id is Command {
  return id in COMMANDS;
}

function runAction(editor: Editor, id: Exclude<BarActionId, "link" | "turnInto">, targets: CommentTargets): void {
  // Its own undo step: Undo must not also take back the words typed just before or after it (the meta y-undo reads).
  const closeUndoStep = (): void => {
    if (STRUCTURAL.has(id)) editor.transact((tr) => void tr.setMeta("closeHistory$", true));
  };
  closeUndoStep();
  if (id === "comment") startComment(editor, targets);
  else if (isCommand(id)) COMMANDS[id](editor);
  else editor.toggleStyles({ [id]: true });
  closeUndoStep();
}

// A press on the bar must not move the focus off the editor, which would close the keyboard.
const keepFocus = (event: SyntheticEvent): void => event.preventDefault();

interface BarProps {
  actions: BarAction[];
  onAction: (id: BarActionId, event: SyntheticEvent<HTMLElement>) => void;
  onSheet: (id: SheetId, button: HTMLElement) => void;
  onDone: () => void;
  /** A finger on Comment or "…", before the browser may drop the selection. */
  onCommentPress: () => void;
}

function Bar({ actions, onAction, onSheet, onDone, onCommentPress }: BarProps): ReactElement {
  return (
    <div className="mobile-editor-bar" role="toolbar" aria-label="Editing" onMouseDown={keepFocus}>
      <div className="mobile-editor-bar__fit">
        <div className="mobile-editor-bar__scroll">
          {actions.map((action) => (
            <Fragment key={action.id}>
              <button
                type="button"
                className={`mobile-editor-bar__button mobile-editor-bar__button--${action.id}`}
                aria-label={action.label}
                aria-pressed={action.pressed}
                disabled={action.disabled}
                onPointerDown={action.id === "comment" ? onCommentPress : undefined}
                onClick={(event) => onAction(action.id, event)}
              >
                {action.glyph}
              </button>
              {action.id === "link" && (
                <button type="button" className="mobile-editor-bar__button" aria-label="Color" onClick={(e) => onSheet("color", e.currentTarget)}>
                  <span className="mobile-editor-bar__color">A</span>
                </button>
              )}
            </Fragment>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="mobile-editor-bar__button"
        aria-label="Block actions"
        onPointerDown={onCommentPress}
        onClick={(e) => onSheet("more", e.currentTarget)}
      >
        …
      </button>
      <button type="button" className="mobile-editor-bar__button mobile-editor-bar__done" aria-label="Done" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function useBarActions(editor: Editor, canComment: boolean): BarAction[] {
  const state = useEditorState({
    editor,
    selector: () => ({
      editable: editor.isEditable,
      canTurn: selectedBlocks(editor).some((block) => Array.isArray(editor.getBlock(block.id)?.content)),
      hasSelection: !editor.prosemirrorState.selection.empty,
      canIndent: editor.canNestBlock(),
      canOutdent: editor.canUnnestBlock(),
      activeStyles: Object.keys(editor.getActiveStyles()),
    }),
  });
  return state.editable ? barActions({ ...state, canComment }) : [];
}

/** "Turn into" for the blocks that were selected when the bar's button was tapped. */
function TurnIntoSheet({ editor, sheet, onClose }: { editor: Editor; sheet: SheetState; onClose: () => void }): ReactElement | null {
  if (sheet?.id !== "turnInto") return null;
  const { ids } = sheet;
  const block = editor.getBlock(ids[0] ?? "");
  if (block === undefined) return null;
  return (
    <Popover anchor={sheet.button} onClose={onClose}>
      <TurnIntoList
        editor={editor}
        block={block}
        onPick={(item) => {
          onClose();
          editor.focus();
          applyTurnInto(editor, ids.map((id) => ({ id })), item);
        }}
      />
    </Popover>
  );
}

type SheetState = { id: "turnInto"; button: HTMLElement; ids: string[] } | { id: "color"; button: HTMLElement; range: TrackedRange } | { id: "more"; button: HTMLElement; block: Block; ids: string[]; quoted: InlineAnchor | null } | null;

/** Colour of the selected text. Written to the range taken at the tap: the tap in the sheet drops the selection. */
function SelectionColors({ editor, anchor, range, onClose }: SelectionColorsProps): ReactElement {
  const [styles] = useState(() => editor.getActiveStyles());
  const pick = (kind: ColorKind, color: string): void => {
    onClose();
    // Back to writing, with the bar up again.
    editor.focus();
    setColorRange(editor, range, { style: kind === "text" ? "textColor" : "backgroundColor", color });
  };
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <ColorGrid text={styles.textColor ?? "default"} background={styles.backgroundColor ?? "default"} onPick={pick} />
    </Popover>
  );
}

/**
 * The words selected when the finger lands on a button: a tap can drop the selection before its click.
 * `take` returns them, or the ones selected now.
 */
function useCommentPress(editor: Editor): [() => void, () => InlineAnchor | null] {
  const current = useLastRange(editor);
  const pressed = useRef<InlineAnchor | null>(null);
  const press = useCallback(() => {
    pressed.current = current();
  }, [current]);
  const take = useCallback((): InlineAnchor | null => {
    const quoted = pressed.current ?? current();
    pressed.current = null;
    return quoted;
  }, [current]);
  return [press, take];
}

/** With text selected the sheet's Comment is about that text, not the whole block. */
function quotedOrBlock(quoted: InlineAnchor | null, { onCommentBlock, onCommentRange }: CommentTargets): CommentTargets["onCommentBlock"] {
  if (quoted === null || onCommentRange === undefined || onCommentBlock === undefined) return onCommentBlock;
  return () => onCommentRange(quoted);
}

/** Must render inside BlockNoteView. */
export function MobileEditorBar({ onCommentBlock, onCommentRange, pagePath }: CommentTargets & { pagePath: string | undefined }): ReactElement {
  const editor = useBlockNoteEditor(editorSchema);
  const focused = useEditorFocus(editor);
  const actions = useBarActions(editor, onCommentBlock !== undefined);
  // Both ranges are taken at the tap and tracked: focusing the URL field can collapse the selection, and a peer's
  // edit can redraw the tapped anchor.
  const [tapped, setTapped] = useState<{ anchor: HTMLAnchorElement; range: TrackedRange } | null>(null);
  const [linking, setLinking] = useState<{ range: TrackedRange; button: HTMLElement; url: string } | null>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const closeTapped = useCallback(() => setTapped(null), []);
  const closeLinkForm = useCallback(() => setLinking(null), []);
  const onLinkTap = useCallback(
    (anchor: HTMLAnchorElement) => setTapped({ anchor, range: trackRange(editor, anchorRange(editor, anchor)) }),
    [editor],
  );
  useLinkTap(editor, onLinkTap);
  const [onCommentPress, takeQuoted] = useCommentPress(editor);
  useKeepTouchSelection(editor);

  const onAction = (id: BarActionId, event: SyntheticEvent<HTMLElement>): void => {
    if (id === "comment") {
      const quoted = takeQuoted();
      if (quoted !== null && onCommentRange !== undefined) return onCommentRange(quoted);
    }
    if (id === "turnInto") return onSheet("turnInto", event.currentTarget);
    if (id !== "link") return runAction(editor, id, { onCommentBlock, onCommentRange });
    const { from, to } = editor.prosemirrorState.selection;
    setLinking({ range: trackRange(editor, { from, to }), button: event.currentTarget, url: editor.getSelectedLinkUrl() ?? "" });
  };

  const sheetFor = (id: SheetId, button: HTMLElement): SheetState => {
    const { from, to } = editor.prosemirrorState.selection;
    if (id === "color") return { id, button, range: trackRange(editor, { from, to }) };
    if (id === "turnInto") return { id, button, ids: selectedBlocks(editor).map((block) => block.id) };
    return { id, button, block: editor.getTextCursorPosition().block, ids: selectedBlocks(editor).map((b) => b.id), quoted: takeQuoted() };
  };

  const onSheet = (id: SheetId, button: HTMLElement): void => {
    setSheet(sheetFor(id, button));
    // The keyboard would cover the sheet.
    editor.domElement?.blur();
  };

  return (
    <>
      {actions.length > 0 && (focused || linking !== null || sheet !== null) && (
        <Bar actions={actions} onAction={onAction} onSheet={onSheet} onDone={() => editor.domElement?.blur()} onCommentPress={onCommentPress} />
      )}
      <TurnIntoSheet editor={editor} sheet={sheet} onClose={closeSheet} />
      {sheet?.id === "color" && <SelectionColors editor={editor} anchor={sheet.button} range={sheet.range} onClose={closeSheet} />}
      {sheet?.id === "more" && (
        <BlockActionsSheet
          editor={editor}
          anchor={sheet.button}
          block={sheet.block}
          ids={sheet.ids}
          pagePath={pagePath}
          onCommentBlock={quotedOrBlock(sheet.quoted, { onCommentBlock, onCommentRange })}
          onMove={(direction) => runAction(editor, direction, { onCommentBlock })}
          onClose={closeSheet}
        />
      )}
      {linking !== null && (
        <Popover anchor={linking.button} onClose={closeLinkForm} width={320} className="link-sheet">
          <LinkForm
            initial={linking.url}
            onSubmit={(url) => {
              closeLinkForm();
              editor.focus();
              setLinkRange(editor, linking.range, url);
            }}
          />
        </Popover>
      )}
      {tapped !== null && (
        <LinkSheet
          anchor={tapped.anchor}
          editable={editor.isEditable}
          onChange={(href) => setLinkRange(editor, tapped.range, href)}
          onClose={closeTapped}
        />
      )}
    </>
  );
}
