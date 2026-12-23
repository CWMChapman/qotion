// The selection toolbar's link button and Cmd/Ctrl+K. Replaces BlockNote's, whose field only takes a URL.
import { isTableCellSelection } from "@blocknote/core";
import { ShowSelectionExtension } from "@blocknote/core/extensions";
import {
  useBlockNoteEditor,
  useComponentsContext,
  useDictionary,
  useEditorDOMElement,
  useEditorState,
  useExtension,
  usePortalElement,
} from "@blocknote/react";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { IconLink } from "../../common/ui/Icons.tsx";
import { LinkForm } from "./LinkForm.tsx";
import { setLinkRange, trackRange } from "./linkRange.ts";
import { editorSchema } from "./schema.ts";

export function LinkButton(): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const domElement = useEditorDOMElement();
  const Components = useComponentsContext();
  const dict = useDictionary();
  const portalElement = usePortalElement();
  const { showSelection } = useExtension(ShowSelectionExtension);
  const [open, setOpen] = useState(false);
  const state = useEditorState({
    editor,
    selector: () => {
      const { selection } = editor.prosemirrorState;
      if (!editor.isEditable || selection.empty || isTableCellSelection(selection)) return undefined;
      return { url: editor.getSelectedLinkUrl() ?? "", from: selection.from, to: selection.to };
    },
  });
  // A changed selection (or a made link) closes the field.
  const key = state === undefined ? "" : `${state.from}:${state.to}:${state.url}`;
  const [openedFor, setOpenedFor] = useState(key);
  if (openedFor !== key) {
    setOpenedFor(key);
    setOpen(false);
  }
  useEffect(() => {
    showSelection(open, "createLinkButton");
    return () => showSelection(false, "createLinkButton");
  }, [open, showSelection]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!editor.isEditable || !(event.metaKey || event.ctrlKey) || event.key !== "k") return;
      event.preventDefault();
      setOpen(true);
    };
    domElement?.addEventListener("keydown", onKeyDown);
    return () => domElement?.removeEventListener("keydown", onKeyDown);
  }, [editor, domElement]);

  if (state === undefined || !Components) return null;
  const toggle = (next: boolean): void => {
    if (!next) editor.focus();
    setOpen(next);
  };
  return (
    <Components.Generic.Popover.Root open={open} onOpenChange={toggle} portalElement={portalElement}>
      <Components.Generic.Popover.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          data-test="createLink"
          label={dict.formatting_toolbar.link.tooltip}
          mainTooltip={dict.formatting_toolbar.link.tooltip}
          icon={<IconLink size={16} />}
          onClick={() => toggle(!open)}
        />
      </Components.Generic.Popover.Trigger>
      <Components.Generic.Popover.Content className="bn-popover-content bn-form-popover link-popover" variant="form-popover">
        <LinkForm
          initial={state.url}
          onSubmit={(url) => {
            const range = trackRange(editor, state);
            toggle(false);
            setLinkRange(editor, range, url);
          }}
        />
      </Components.Generic.Popover.Content>
    </Components.Generic.Popover.Root>
  );
}
