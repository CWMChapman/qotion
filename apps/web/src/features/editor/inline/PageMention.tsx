import { createReactInlineContentSpec } from "@blocknote/react";
import { PageId } from "@tn/core/contracts";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { activeWorkspace, navigate, pagePath } from "../../../common/routing/index.ts";
import { IconPage } from "../../../common/ui/Icons.tsx";
import { sidebarStore } from "../../sidebar/index.ts";
import "./PageMention.css";
import { useUnlistedPage } from "./useUnlistedPage.ts";

function open(pageId: PageId): void {
  const workspace = activeWorkspace();
  if (workspace !== null) navigate(pagePath(workspace, pageId));
}

/**
 * Marks a removed link that is the only content of its block, so the stylesheet can drop the empty row. The row is
 * still editable (Backspace from the next block merges into it) and typing does not re-render this node view, so
 * the mark follows the DOM.
 */
function GoneMention(): ReactElement {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const span = ref.current;
    if (span === null) return;
    const mark = (): void => {
      const text = span.closest(".bn-inline-content")?.textContent ?? "";
      span.toggleAttribute("data-alone", text.replace(/[\s\u200b\u2060\ufeff]/g, "") === "");
    };
    mark();
    // The editor root, not the block: an edit may move this node view into another block.
    const root = span.closest(".bn-editor") ?? span.closest(".bn-inline-content");
    if (root === null) return;
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return <span ref={ref} className="page-mention-gone" hidden />;
}

/** The page from the sidebar tree, else from the server; "gone" for a trashed or deleted one. */
function useMentionedPage(id: PageId | undefined): { title: string; icon: string | null } | "gone" | undefined {
  const listed = useSyncExternalStore(sidebarStore.subscribe, () =>
    id === undefined ? undefined : sidebarStore.getState().pages[id],
  );
  const scope = useSyncExternalStore(sidebarStore.subscribe, () =>
    sidebarStore.getState().loaded ? sidebarStore.getState().scope : null,
  );
  const unlisted = useUnlistedPage(listed === undefined ? id : undefined, scope);
  if (listed !== undefined) return listed;
  if (unlisted === null) return undefined;
  return unlisted.gone ? "gone" : unlisted;
}

/** A page's icon and live title. A trashed or deleted page leaves no link. */
export function PageMentionChip({ pageId }: { pageId: string }): ReactElement {
  const parsed = PageId.safeParse(pageId);
  const id = parsed.success ? parsed.data : undefined;
  const page = useMentionedPage(id);
  if (page === "gone") return <GoneMention />;
  return (
    <button type="button" className="page-mention" onClick={() => id !== undefined && open(id)}>
      <span className="page-mention__icon" aria-hidden="true">
        {page?.icon ?? <IconPage size={16} />}
      </span>
      <span className="page-mention__title">{page?.title || "Untitled"}</span>
    </button>
  );
}

export const PageMention = createReactInlineContentSpec(
  { type: "pageMention", propSchema: { pageId: { default: "" } }, content: "none" },
  { render: (props): ReactElement => <PageMentionChip pageId={props.inlineContent.props.pageId} /> },
);
