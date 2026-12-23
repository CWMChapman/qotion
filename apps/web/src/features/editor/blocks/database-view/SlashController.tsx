// The `/` suggestion menu: opens only at a word start and gets out of the way when it has nothing to offer.
// Must render inside `BlockNoteView`.
import { filterSuggestionItems } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import {
  type DefaultReactSuggestionItem,
  SuggestionMenuController,
  useBlockNoteEditor,
  useExtension,
  useExtensionState,
} from "@blocknote/react";
import { useCallback, useEffect } from "react";
import type { ReactElement } from "react";
import { scrollCaretWhenMenuDocks } from "../../barScrollMargin.ts";
import { applyBlockLabels, shouldOpenSlashMenu } from "./slashItems.ts";
import "./SlashMenu.css";

export interface SlashControllerProps {
  /** Every item the menu can offer, before filtering by the query. */
  allItems: () => DefaultReactSuggestionItem[];
}

/** The menu's empty text, as Notion words it. */
function setNoResultsLabel(dictionary: { suggestion_menu: { no_items_title: string } }): void {
  dictionary.suggestion_menu.no_items_title = "No results";
}

export function SlashController({ allItems }: SlashControllerProps): ReactElement {
  const editor = useBlockNoteEditor();
  const menu = useExtension(SuggestionMenu);
  const query = useExtensionState(SuggestionMenu, {
    selector: (state) => (state?.show === true && state.triggerCharacter === "/" ? state.query : undefined),
  });
  const matches = useCallback((q: string) => filterSuggestionItems(allItems(), q), [allItems]);
  const getItems = useCallback(async (q: string) => matches(q), [matches]);

  useEffect(() => {
    setNoResultsLabel(editor.dictionary);
    applyBlockLabels(editor.dictionary);
  }, [editor]);

  useEffect(() => (query === undefined ? undefined : scrollCaretWhenMenuDocks(editor.prosemirrorView)), [editor, query]);

  // "a / b" and "see /tmp now" are text. (BlockNote itself closes it three characters past the last match.)
  useEffect(() => {
    if (query === undefined || !query.includes(" ")) return;
    if (query.startsWith(" ") || matches(query).length === 0) menu.closeMenu();
  }, [query, matches, menu]);

  // BlockNote swallows Enter while "No results" shows. Close the menu and hand the key to the editor's own keymaps.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Enter" || event.isComposing || !menu.shown()) return;
      const state = menu.store.state;
      const view = editor.prosemirrorView;
      if (state?.triggerCharacter !== "/" || !(event.target instanceof Node) || !view.dom.contains(event.target)) return;
      if (matches(state.query).length > 0) return;
      event.preventDefault();
      event.stopPropagation();
      menu.closeMenu();
      view.someProp("handleKeyDown", (handle) => handle(view, event));
    };
    // On the window, so it runs before the menu's own listener on the editor.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editor, menu, matches]);

  return <SuggestionMenuController triggerCharacter="/" getItems={getItems} shouldOpen={shouldOpenSlashMenu} />;
}
