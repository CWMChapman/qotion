import { useBlockNoteEditor } from "@blocknote/react";
import { useEffect } from "react";
import { isCommentKey } from "./blockMenuParts.tsx";
import { startComment, type CommentTargets } from "./comments/startComment.ts";
import { editorSchema } from "./schema.ts";

/** Cmd+Shift+M (Ctrl+Shift+M) comments on the selected text, or on the caret's block. Must render inside BlockNoteView. */
export function CommentShortcut({ onCommentBlock, onCommentRange }: CommentTargets): null {
  const editor = useBlockNoteEditor(editorSchema);
  useEffect(() => {
    if (onCommentBlock === undefined) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isCommentKey(event) || !(event.target instanceof Node) || !editor.domElement?.contains(event.target)) return;
      event.preventDefault();
      startComment(editor, { onCommentBlock, onCommentRange });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor, onCommentBlock, onCommentRange]);
  return null;
}
