import { useEffect, useState } from "react";
import { PageId, type RowId } from "@tn/core/contracts";
import { getSocket } from "../../common/realtime/index.ts";
import { useAccount } from "../account/index.ts";
import { pageApi } from "./api.ts";

/**
 * The peeked row page's Small text setting. The page store holds the page behind the peek, so this reads the row's
 * own page and follows its live changes. Off until known (and offline).
 */
export function usePeekClassName(rowId: RowId): string {
  const { accountIndex, userId, workspace } = useAccount();
  const [setting, setSetting] = useState<{ rowId: RowId; on: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    const pageId = PageId.parse(rowId);
    // Bumped by every read and live event: a response older than either is dropped.
    let latest = 0;
    const read = async (): Promise<void> => {
      const seq = ++latest;
      try {
        const { page } = await pageApi.get({ account: accountIndex, userId, workspaceId: workspace.id }, pageId);
        if (live && seq === latest) setSetting({ rowId, on: page.smallText === true });
      } catch {
        // Unreadable: the peek keeps the normal size.
      }
    };
    void read();
    const socket = getSocket(accountIndex, userId, workspace.id);
    const offEvents = socket.subscribe((event) => {
      if (event.event !== "page.updated" || event.pageId !== pageId) return;
      const on = event.changed.smallText;
      if (on === undefined) return;
      latest += 1;
      setSetting({ rowId, on });
    });
    const offReset = socket.onReset(() => void read());
    return () => {
      live = false;
      offEvents();
      offReset();
    };
  }, [rowId, accountIndex, userId, workspace.id]);

  return setting?.rowId === rowId && setting.on ? "peek peek--small-text" : "peek";
}
