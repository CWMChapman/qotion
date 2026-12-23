import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { useMemo, useSyncExternalStore } from "react";
import { type AccountState, accountStore } from "./store.ts";

export interface ActiveAccount {
  accountIndex: number;
  userId: UserId;
  workspace: {
    id: WorkspaceId;
    slug: string;
    name: string;
  };
}

// Selectors must return stable references or useSyncExternalStore loops.
export function useAccountStore<T>(select: (state: AccountState) => T): T {
  return useSyncExternalStore(accountStore.subscribe, () => select(accountStore.getState()));
}

/** Returns the active account index, userId, and workspace summary inside `<AccountGate>`. */
export function useAccount(): ActiveAccount {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);

  return useMemo(() => {
    if (current === null || workspace === null) {
      throw new Error("useAccount() must be used inside <AccountGate>");
    }
    return {
      accountIndex: current.index,
      userId: current.user.userId,
      workspace: {
        id: workspace.workspace.id,
        slug: workspace.workspace.slug,
        name: workspace.workspace.name,
      },
    };
  }, [current, workspace]);
}
