// Block "Move to": the page picker, the move itself and its "Moved to … Undo / Open" notice.
import { useCallback, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { PageId, type PageId as PageIdType } from "@tn/core/contracts";
import { randomUuid } from "../../../common/id/randomUuid.ts";
import { navigate, pagePath } from "../../../common/routing/index.ts";
import { toastStore } from "../../../common/ui/index.ts";
import type { MoveBlocksHandler, MoveOrigin } from "../../editor/index.ts";
import { searchApi } from "../../search/index.ts";
import { actionFailureText } from "../actions.ts";
import { moveBlocks, type PageContext } from "../api.ts";
import { MovePageDialog } from "./MovePageDialog.tsx";
import type { Ws } from "./pageCommands.ts";

interface Pending {
  blockIds: string[];
  origin: MoveOrigin;
}

interface Moved {
  sourceId: PageIdType;
  targetId: PageIdType;
  title: string;
  /** The blocks' ids on the target. */
  blockIds: string[];
  runs: MoveOrigin["runs"];
}

const failed = (err: unknown): void => void toastStore.show({ message: actionFailureText("Couldn't move the blocks", err) });

/** The reverse move, run by run, each back after the block it followed. */
async function undoMove(ctx: PageContext, moved: Moved): Promise<void> {
  let at = 0;
  for (const { count, afterBlockId } of moved.runs) {
    await moveBlocks({
      ctx,
      pageId: moved.targetId,
      targetPageId: moved.sourceId,
      blockIds: moved.blockIds.slice(at, at + count),
      afterBlockId,
      clientMutationId: randomUuid(),
    });
    at += count;
  }
}

// Outside the hook: the notice and a running move outlive their editor host (a closed peek).
const moving = new Set<PageIdType>();
let noticeId: number | undefined;

/** A shared toast, so it stacks with the others and keeps its Undo when the host unmounts. */
function showMoved(ctx: PageContext, ws: Ws, moved: Moved): void {
  noticeId = toastStore.show({
    message: `Moved to ${moved.title}`,
    action: { label: "Undo", onAction: () => undoMove(ctx, moved).catch(failed) },
    secondary: { label: "Open", onAction: () => navigate(pagePath(ws, moved.targetId)) },
  });
}

export interface BlockMove {
  /** For the editor of `pageId`. */
  onMoveBlocks: MoveBlocksHandler;
  /** The picker; render beside the editor. */
  ui: ReactElement;
}

export function useBlockMove(pageId: PageIdType, ctx: PageContext, ws: Ws): BlockMove {
  const [pending, setPending] = useState<Pending | null>(null);
  // The moved blocks stay in the source until sync: a second move of them would fail.
  const onMoveBlocks = useCallback<MoveBlocksHandler>(
    (blockIds, origin) => {
      if (moving.has(pageId)) toastStore.show({ message: "Still moving the blocks" });
      else setPending({ blockIds, origin });
    },
    [pageId],
  );

  const searchRows = useCallback(
    async (q: string) => (await searchApi.search({ workspaceId: ctx.workspaceId, account: ctx.account, query: { q, kind: "row", titleOnly: true, limit: 20 } })).hits,
    [ctx.workspaceId, ctx.account],
  );

  const move = ({ blockIds, origin }: Pending, target: { id: PageIdType; title: string }): void => {
    setPending(null);
    if (noticeId !== undefined) toastStore.dismiss(noticeId);
    moving.add(pageId);
    let handedBack: Element | null = null;
    // After the dialog has closed and returned focus.
    setTimeout(() => (handedBack = document.activeElement));
    void moveBlocks({ ctx, pageId, targetPageId: target.id, blockIds, clientMutationId: randomUuid() })
      .then((res) => {
        origin.restoreCaret(handedBack);
        showMoved(ctx, ws, { sourceId: pageId, targetId: target.id, title: target.title, blockIds: res.blockIds, runs: origin.runs });
      }, failed)
      .finally(() => moving.delete(pageId));
  };

  const ui = (
    <>
      {pending !== null &&
        createPortal(
          <MovePageDialog
            mode="blocks"
            searchRows={searchRows}
            pageId={pageId}
            onSelect={(target, title) => {
              if (target.parentPageId !== null) move(pending, { id: PageId.parse(target.parentPageId), title });
            }}
            onClose={() => setPending(null)}
          />,
          document.body,
        )}
    </>
  );
  return { onMoveBlocks, ui };
}
