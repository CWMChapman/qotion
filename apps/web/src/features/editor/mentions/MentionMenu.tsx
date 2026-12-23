import { SuggestionMenu } from "@blocknote/core/extensions";
import { SuggestionMenuController, useBlockNoteEditor, useExtension, useExtensionState, type SuggestionMenuProps } from "@blocknote/react";
import { useCallback, useEffect } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { sidebarStore } from "../../sidebar/index.ts";
import { scrollCaretWhenMenuDocks } from "../barScrollMargin.ts";
import { editorSchema } from "../schema.ts";
import { recentPageIds, type MentionSearch } from "./api.ts";
import { insertMention } from "./insertMention.ts";
import { insertPageMention } from "./insertPageMention.ts";
import { MentionList } from "./MentionList.tsx";
import { toMentionItems, toPageItems, withDateItems, type MentionItem, type PageItem } from "./items.ts";

/** The keys BlockNote's menu takes from the editor while it is mounted. */
const MENU_KEYS = ["Enter", "ArrowUp", "ArrowDown", "PageUp", "PageDown"];

export interface MentionMenuProps {
  search: MentionSearch;
}

/**
 * A menu with no match hides but stays open, so a corrected typo or a committed IME word finds people again
 * (BlockNote closes it three characters past the last match). Enter, the arrows and Page Up/Down are then the editor's.
 */
function MentionSuggestions(props: SuggestionMenuProps<MentionItem>): ReactElement | null {
  const editor = useBlockNoteEditor(editorSchema);
  const menu = useExtension(SuggestionMenu);
  const empty = props.loadingState === "loaded" && props.items.length === 0;
  const query = useExtensionState(SuggestionMenu, { selector: (state) => state?.query });
  // Names have spaces; a query with a space and no match is ordinary text.
  useEffect(() => {
    if (empty && query?.includes(" ") === true) menu.closeMenu();
  }, [empty, query, menu]);
  useEffect(() => {
    if (!empty) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!MENU_KEYS.includes(event.key) || event.isComposing || !menu.shown()) return;
      if (!(event.target instanceof Node) || !editor.prosemirrorView.dom.contains(event.target)) return;
      // Unmounted before the event reaches the editor: the menu's listener is gone and the key goes on as usual.
      flushSync(() => menu.closeMenu());
    };
    // On the window, so it runs before the menu's own listener on the editor.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [empty, editor, menu]);
  // The phone's docked menu must not cover the "@query" line.
  useEffect(() => (empty ? undefined : scrollCaretWhenMenuDocks(editor.prosemirrorView)), [empty, editor, query, props.items]);
  return empty ? null : <MentionList {...props} />;
}

function pageMatches(query: string, currentPageId: string | undefined): PageItem[] {
  const pages = Object.values(sidebarStore.getState().pages);
  return toPageItems({ pages, query, recent: recentPageIds(), currentPageId });
}

/** `@` offers people, pages and dates, `[[` pages only; choosing a row inserts it inline. Must render inside BlockNoteView. */
export function MentionMenu({ search }: MentionMenuProps): ReactElement {
  const editor = useBlockNoteEditor(editorSchema);
  const getItems = useCallback(
    async (query: string): Promise<MentionItem[]> => {
      // A failed member lookup (offline) still offers the pages.
      const people = await search(query).catch(() => []);
      const ctx = { now: new Date(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      return withDateItems([...toMentionItems(people), ...pageMatches(query, search.pageId)], query, ctx);
    },
    [search],
  );
  const getPages = useCallback(async (query: string): Promise<MentionItem[]> => pageMatches(query, search.pageId), [search]);
  const onItemClick = useCallback(
    (item: MentionItem): void => {
      if (item.kind === "person") insertMention(editor, item.userId);
      else if (item.kind === "date") editor.insertInlineContent([{ type: "dateMention", props: { date: item.date } }]);
      else insertPageMention(editor, item.pageId);
    },
    [editor],
  );
  return (
    <>
      <SuggestionMenuController triggerCharacter="@" getItems={getItems} suggestionMenuComponent={MentionSuggestions} onItemClick={onItemClick} />
      <SuggestionMenuController triggerCharacter="[[" getItems={getPages} suggestionMenuComponent={MentionSuggestions} onItemClick={onItemClick} />
    </>
  );
}
