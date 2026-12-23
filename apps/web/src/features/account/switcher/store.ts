import type { DeviceAccount, UserId, WorkspaceSummary } from "@tn/core/contracts";
import { isNavigatorOffline, isNetworkFailure } from "../../../common/api/errors.ts";
import { loadOfflineAccounts } from "../../../common/offline/accounts.ts";
import { isOfflineError } from "../../../common/offline/errors.ts";
import { wipeUser } from "../../../common/offline/wipe.ts";
import { switcherApi, type SwitcherApi } from "./api.ts";

export type SwitcherAccountStatus = "loading" | "ready" | "error";

export interface SwitcherAccount {
  index: number;
  userId: UserId;
  name: string;
  email: string;
  image: string | null;
  workspaces: readonly WorkspaceSummary[];
  status: SwitcherAccountStatus;
}

export interface SwitcherState {
  accounts: readonly SwitcherAccount[];
  /** `offline`: the accounts are what this device remembers; logging out is unavailable. */
  status: "idle" | "loading" | "ready" | "offline" | "error";
  error: string | null;
}

export interface SwitcherStore {
  getState(): SwitcherState;
  subscribe(listener: () => void): () => void;
  actions: {
    load(): Promise<void>;
    create(accountIndex: number, name: string): Promise<WorkspaceSummary>;
    signOut(index: number): Promise<void>;
    signOutAll(): Promise<void>;
  };
}

interface StoreContext {
  apiClient: SwitcherApi;
  getState: () => SwitcherState;
  setState: (patch: Partial<SwitcherState>) => void;
}

const INITIAL_STATE: SwitcherState = {
  accounts: [],
  status: "idle",
  error: null,
};

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Unexpected error";
}

function toSwitcherAccount(
  account: DeviceAccount,
  workspaces: readonly WorkspaceSummary[],
  status: SwitcherAccountStatus,
): SwitcherAccount {
  return {
    index: account.index,
    userId: account.userId,
    name: account.name,
    email: account.email,
    image: account.image,
    workspaces,
    status,
  };
}

function isConnectionFailure(err: unknown): boolean {
  return isNavigatorOffline() || isOfflineError(err) || isNetworkFailure(err);
}

/** The accounts shown without a server: those already listed, else the device's offline directory. */
function rememberedAccounts(ctx: StoreContext): readonly SwitcherAccount[] {
  const known = ctx.getState().accounts;
  if (known.length > 0) return known;
  return loadOfflineAccounts().map((a) => toSwitcherAccount({ ...a, email: "", image: null }, [], "ready"));
}

async function runLoad(ctx: StoreContext): Promise<void> {
  // A reload (Retry, reopening the menu) stays `offline` until it knows better, so Log out never flashes enabled.
  ctx.setState({ status: ctx.getState().status === "offline" ? "offline" : "loading", error: null });
  let deviceAccounts: readonly DeviceAccount[];
  try {
    deviceAccounts = await ctx.apiClient.listAccounts();
  } catch (err) {
    const remembered = isConnectionFailure(err) ? rememberedAccounts(ctx) : [];
    if (remembered.length > 0) ctx.setState({ accounts: remembered, status: "offline", error: null });
    else ctx.setState({ status: "error", error: errorMessage(err) });
    return;
  }

  const results = await Promise.allSettled(
    deviceAccounts.map((account) => ctx.apiClient.listWorkspaces(account.index, account.userId)),
  );

  const known = new Map(ctx.getState().accounts.map((a) => [a.userId, a]));
  // The account list itself is answered from memory without a server, so the workspace calls are the real probe.
  const offline = isNavigatorOffline() || results.some((r) => r.status === "rejected" && isConnectionFailure(r.reason));
  const accounts = deviceAccounts.map((account, idx) => {
    const result = results[idx];
    if (result !== undefined && result.status === "fulfilled") {
      return toSwitcherAccount(account, result.value, "ready");
    }
    // Offline an uncached list is not an error: keep what was shown before.
    if (offline) return toSwitcherAccount(account, known.get(account.userId)?.workspaces ?? [], "ready");
    return toSwitcherAccount(account, [], "error");
  });

  ctx.setState({ accounts, status: offline ? "offline" : "ready", error: null });
}

async function runCreate(ctx: StoreContext, accountIndex: number, name: string): Promise<WorkspaceSummary> {
  const existing = ctx.getState().accounts.find((a) => a.index === accountIndex);
  const userId = existing?.userId ?? (await ctx.apiClient.listAccounts()).find((a) => a.index === accountIndex)?.userId;
  if (userId === undefined) {
    throw new Error(`Account ${accountIndex} is not signed in`);
  }

  const workspace = await ctx.apiClient.createWorkspace(accountIndex, userId, name);
  const accounts = ctx.getState().accounts.map((account) => {
    if (account.userId !== userId) return account;
    const alreadyHas = account.workspaces.some((w) => w.id === workspace.id);
    if (alreadyHas) return account;
    return { ...account, workspaces: [...account.workspaces, workspace] };
  });
  ctx.setState({ accounts });
  return workspace;
}

async function runSignOut(ctx: StoreContext, index: number): Promise<void> {
  const target = ctx.getState().accounts.find((a) => a.index === index);
  if (target === undefined) return;

  await ctx.apiClient.signOut(target.index, target.userId);
  await wipeUser(target.userId);
  const remaining = await ctx.apiClient.refreshAccounts();
  const previousByUser = new Map(ctx.getState().accounts.map((a) => [a.userId, a]));

  const accounts = remaining.map((account) => {
    const prev = previousByUser.get(account.userId);
    if (prev !== undefined) {
      return toSwitcherAccount(account, prev.workspaces, prev.status);
    }
    return toSwitcherAccount(account, [], "loading");
  });

  ctx.setState({ accounts, status: "ready", error: null });
}

/** Highest index first: signing one out shifts every later index down, never an earlier one. */
async function runSignOutAll(ctx: StoreContext): Promise<void> {
  const indexes = ctx
    .getState()
    .accounts.map((a) => a.index)
    .sort((a, b) => b - a);
  for (const index of indexes) await runSignOut(ctx, index);
}

export function createSwitcherStore(deps: { api?: SwitcherApi } = {}): SwitcherStore {
  const apiClient = deps.api ?? switcherApi;
  let state: SwitcherState = INITIAL_STATE;
  const listeners = new Set<() => void>();

  const ctx: StoreContext = {
    apiClient,
    getState: () => state,
    setState: (patch) => {
      state = { ...state, ...patch };
      for (const listener of listeners) listener();
    },
  };

  return {
    getState: ctx.getState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    actions: {
      load: () => runLoad(ctx),
      create: (accountIndex, name) => runCreate(ctx, accountIndex, name),
      signOut: (index) => runSignOut(ctx, index),
      signOutAll: () => runSignOutAll(ctx),
    },
  };
}

export const switcherStore = createSwitcherStore();
export const switcherActions = switcherStore.actions;
