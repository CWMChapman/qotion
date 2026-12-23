import { createExtension } from "@blocknote/core";
import { PageId } from "@tn/core/contracts";
import { activeWorkspace } from "../../../common/routing/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { insertPageMention } from "./insertPageMention.ts";

const PAGE_PATH = /^\/u\/\d+\/w\/([^/]+)\/p\/([^/]+)$/;

/** The page id when `text` is exactly a page URL of this origin and workspace (query and hash ignored), else null. */
export function pageIdOfUrl(text: string, here: { origin: string; slug: string }): PageId | null {
  const value = text.trim();
  const url = !/\s/.test(value) && URL.canParse(value) ? new URL(value) : null;
  if (url === null || url.origin !== here.origin) return null;
  const match = PAGE_PATH.exec(url.pathname);
  if (match === null || match[1] !== here.slug) return null;
  const id = PageId.safeParse(match[2]);
  return id.success ? id.data : null;
}

function pastedPage(event: ClipboardEvent): PageId | null {
  const slug = activeWorkspace()?.slug;
  const text = event.clipboardData?.getData("text/plain");
  if (slug === undefined || text === undefined) return null;
  const id = pageIdOfUrl(text, { origin: window.location.origin, slug });
  // A page the tree does not know (a database row, no access) stays a link: it would read "Untitled".
  return id !== null && sidebarStore.getState().pages[id] !== undefined ? id : null;
}

/** Pasting a page's URL inserts a page mention instead of a raw link. */
export const pastePageLink = createExtension(({ editor }) => ({
  key: "paste-page-link",
  mount: ({ dom, signal }) => {
    const onPaste = (event: ClipboardEvent): void => {
      if (!editor.isEditable || editor.getSelectedText() !== "") return;
      if (editor.getTextCursorPosition().block.type === "codeBlock") return;
      const pageId = pastedPage(event);
      if (pageId === null) return;
      // ProseMirror and BlockNote skip an event whose default is already prevented.
      event.preventDefault();
      insertPageMention(editor, pageId);
    };
    dom.addEventListener("paste", onPaste, { capture: true, signal });
  },
}));
