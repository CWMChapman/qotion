import { isNetworkFailure } from "./errors.ts";
import { AccountsResponse, type DeviceAccount, type UserId } from "@tn/core/contracts";

export interface AccountDirectory {
  list(): Promise<readonly DeviceAccount[]>;
  refresh(): Promise<readonly DeviceAccount[]>;
  userIdFor(index: number): UserId | null;
  indexFor(userId: UserId): number | null;
}

/** Where the directory remembers the signed-in accounts so an offline boot can still resolve `/u/:n`. */
export interface OfflineAccountStore {
  load(): readonly DeviceAccount[];
  save(accounts: readonly DeviceAccount[]): void;
}

export function createAccountDirectory(
  fetchJson: (path: string) => Promise<unknown>,
  offline?: OfflineAccountStore,
): AccountDirectory {
  let cached: readonly DeviceAccount[] | null = null;
  let inFlight: Promise<readonly DeviceAccount[]> | null = null;

  async function refresh(): Promise<readonly DeviceAccount[]> {
    if (inFlight !== null) {
      return inFlight;
    }
    inFlight = fetchJson("/api/v1/accounts")
      .then((raw) => {
        const parsed = AccountsResponse.parse(raw);
        cached = parsed.accounts;
        offline?.save(cached);
        return cached;
      })
      .catch((err: unknown) => {
        const remembered = offline?.load() ?? [];
        if (!isNetworkFailure(err) || remembered.length === 0) throw err;
        cached = remembered;
        return cached;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }

  async function list(): Promise<readonly DeviceAccount[]> {
    if (cached !== null) {
      return cached;
    }
    return refresh();
  }

  function userIdFor(index: number): UserId | null {
    if (cached === null) {
      return null;
    }
    const found = cached.find((account) => account.index === index);
    return found !== undefined ? found.userId : null;
  }

  function indexFor(userId: UserId): number | null {
    if (cached === null) {
      return null;
    }
    const found = cached.find((account) => account.userId === userId);
    return found !== undefined ? found.index : null;
  }

  return {
    list,
    refresh,
    userIdFor,
    indexFor,
  };
}
