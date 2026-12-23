// Who changed the page last, for the page menu footer; read from the page's activity when the menu opens.
import { useEffect, useState } from "react";
import type { PageId } from "@tn/core/contracts";
import { useAccount } from "../account/index.ts";
import { activityApi } from "./activity/api.ts";
import { formatActor } from "./activity/store.ts";

export interface LastEdit {
  by: string;
  at: string;
}

export function useLastEdited(pageId: PageId): LastEdit | null {
  const { accountIndex, userId, workspace } = useAccount();
  const workspaceId = workspace.id;
  const [edit, setEdit] = useState<(LastEdit & { pageId: PageId }) | null>(null);

  useEffect(() => {
    let cancelled = false;
    void activityApi
      .list({ account: accountIndex, userId, workspaceId }, pageId, { limit: 1 })
      .then((res) => {
        const item = res.items[0];
        if (!cancelled && item !== undefined) setEdit({ pageId, by: formatActor(item.actor), at: item.at });
      })
      .catch(() => {
        // Offline or no history: the menu simply has no footer.
      });
    return () => {
      cancelled = true;
    };
  }, [accountIndex, userId, workspaceId, pageId]);

  return edit?.pageId === pageId ? edit : null;
}
