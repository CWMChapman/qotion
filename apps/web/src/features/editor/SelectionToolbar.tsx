// The toolbar over a text selection: Notion's set, without alignment and indent buttons.
import {
  BasicTextStyleButton,
  ColorStyleButton,
  FileCaptionButton,
  FileDeleteButton,
  FileDownloadButton,
  FilePreviewButton,
  FileRenameButton,
  FileReplaceButton,
  FormattingToolbarController,
  TableCellMergeButton,
  useBlockNoteEditor,
  useComponentsContext,
  useEditorState,
} from "@blocknote/react";
import { useMemo } from "react";
import type { ReactElement } from "react";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { LinkButton } from "./LinkButton.tsx";
import { turnIntoItems } from "./blockMenuParts.tsx";
import { startComment, type CommentTargets } from "./comments/startComment.ts";
import { MobileEditorBar } from "./MobileEditorBar.tsx";
import { editorSchema } from "./schema.ts";
import { applyTurnInto } from "./turnInto.ts";
import "./components/CollabChrome.css";

export interface SelectionToolbarProps extends CommentTargets {
  /** Path of the page holding the editor, used for block links on touch screens. */
  pagePath: string | undefined;
}

function CommentButton(targets: CommentTargets): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const Components = useComponentsContext();
  if (!Components) return null;
  return (
    <Components.FormattingToolbar.Button
      className="bn-button selection-toolbar__comment"
      label="Comment"
      mainTooltip="Comment"
      onClick={() => startComment(editor, targets)}
    >
      Comment
    </Components.FormattingToolbar.Button>
  );
}

/** BlockNote's block type button, with Callout in the list and our Turn into (caret, colours, one undo step). */
function TurnIntoSelect(): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const Components = useComponentsContext();
  const blocks = useEditorState({ editor, selector: ({ editor: e }) => e.getSelection()?.blocks ?? [e.getTextCursorPosition().block] });
  const [first] = blocks;
  if (!Components || !editor.isEditable || first === undefined || !Array.isArray(first.content)) return null;
  const props: Record<string, unknown> = first.props;
  const items = turnIntoItems(editor).map((item) => ({
    text: item.name,
    icon: <item.icon size={16} />,
    isSelected: item.type === first.type && Object.entries(item.props ?? {}).every(([key, value]) => (props[key] ?? false) === value),
    onClick: () => {
      editor.focus();
      applyTurnInto(editor, blocks, item);
    },
  }));
  return <Components.FormattingToolbar.Select className="bn-select" items={items} portalElement={null} />;
}

function Toolbar({ onCommentBlock, onCommentRange }: CommentTargets): ReactElement | null {
  const Components = useComponentsContext();
  if (!Components) return null;
  return (
    <Components.FormattingToolbar.Root className="bn-toolbar bn-formatting-toolbar selection-toolbar">
      <TurnIntoSelect />
      <TableCellMergeButton />
      <FileCaptionButton />
      <FileReplaceButton />
      <FileRenameButton />
      <FileDeleteButton />
      <FileDownloadButton />
      <FilePreviewButton />
      <BasicTextStyleButton basicTextStyle="bold" />
      <BasicTextStyleButton basicTextStyle="italic" />
      <BasicTextStyleButton basicTextStyle="underline" />
      <BasicTextStyleButton basicTextStyle="strike" />
      <BasicTextStyleButton basicTextStyle="code" />
      <LinkButton />
      <ColorStyleButton />
      {onCommentBlock === undefined ? null : <CommentButton onCommentBlock={onCommentBlock} onCommentRange={onCommentRange} />}
    </Components.FormattingToolbar.Root>
  );
}

/**
 * Must render inside a BlockNoteView with `formattingToolbar={false}`: next to the default toolbar, which shares
 * the open state, a press on this one counts as "outside" and closes both before the click lands.
 */
export function SelectionToolbar({ onCommentBlock, onCommentRange, pagePath }: SelectionToolbarProps): ReactElement {
  const toolbar = useMemo(
    () => () => <Toolbar onCommentBlock={onCommentBlock} onCommentRange={onCommentRange} />,
    [onCommentBlock, onCommentRange],
  );
  // Touch screens get the docked keyboard bar: the floating toolbar is wider than the screen.
  const isMobile = useIsMobile();
  if (isMobile) return <MobileEditorBar onCommentBlock={onCommentBlock} onCommentRange={onCommentRange} pagePath={pagePath} />;
  return <FormattingToolbarController formattingToolbar={toolbar} />;
}
