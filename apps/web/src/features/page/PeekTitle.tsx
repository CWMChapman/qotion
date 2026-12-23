import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { PageId, type CollectionId, type RowId } from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import { randomUuid } from "../../common/id/randomUuid.ts";
import { useAccount } from "../account/index.ts";
import { databaseActions, databaseSelectors, useDatabase } from "../database/index.ts";
import { pageApi } from "./api.ts";
import { useAutoHeight } from "./useAutoHeight.ts";

export const PEEK_TITLE_DEBOUNCE_MS = 300;

export interface PeekTitleProps {
  rowId: RowId;
  collectionId: CollectionId;
  /** Enter in the title: move on to the page body. */
  onEnter: () => void;
}

/**
 * The row's title, editable; saved like the table's title cell (debounced, flushed on blur, unmount and when the
 * tab is hidden). A title still pending when the page unloads is sent with a request that outlives the document.
 */
export function PeekTitle({ rowId, collectionId, onEnter }: PeekTitleProps): ReactElement {
  const title = useDatabase((s) => s.rows[rowId]?.title ?? "");
  const titleId = useDatabase((s) => databaseSelectors.properties(s, collectionId).find((d) => d.type === "title")?.id);
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ref = useRef<HTMLTextAreaElement>(null);
  const value = draft ?? title;
  const { accountIndex, userId, workspace } = useAccount();

  const flush = useCallback((): void => {
    clearTimeout(timer.current);
    // Until the title property is known the typed text stays pending, never dropped.
    if (titleId === undefined) return;
    const text = pending.current;
    pending.current = null;
    if (text !== null) databaseActions.patchRow(rowId, { [titleId]: richTextFromPlain(text) });
  }, [rowId, titleId]);

  useEffect(() => flush, [flush]);

  useEffect(() => {
    const onHide = (): void => {
      const text = pending.current;
      if (text === null) return;
      const send = pageApi.patchTitleKeepalive;
      // Offline, the row patch can be queued; the title request cannot.
      if (send === undefined || !navigator.onLine) return flush();
      clearTimeout(timer.current);
      pending.current = null;
      const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
      void send({ ctx, pageId: PageId.parse(rowId), title: text, clientMutationId: randomUuid() }).catch(() => {
        pending.current ??= text;
        flush();
      });
    };
    // A hidden tab lives on: save through the store so the row's version stays current.
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flush, rowId, accountIndex, userId, workspace.id]);

  useEffect(() => {
    if (ref.current?.value === "") ref.current.focus();
  }, []);

  useAutoHeight(ref);

  return (
    <textarea
      ref={ref}
      className="peek-title"
      aria-label="Row title"
      placeholder="Untitled"
      rows={1}
      enterKeyHint="next"
      autoCapitalize="sentences"
      readOnly={titleId === undefined}
      value={value}
      onChange={(event) => {
        const text = event.target.value.replace(/[\r\n]+/g, " ");
        setDraft(text);
        pending.current = text;
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, PEEK_TITLE_DEBOUNCE_MS);
      }}
      onBlur={() => {
        flush();
        setDraft(null);
      }}
      onKeyDown={(event) => {
        // Cmd/Ctrl+Enter is the peek's "Open in full page".
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        onEnter();
      }}
    />
  );
}
