import {
  CreateWorkspaceResponse,
  type DeviceAccount,
  type UserId,
  WorkspacesResponse,
  type WorkspaceSummary,
} from "@tn/core/contracts";
import { api, requireOnline, type ResponseSchema } from "../../../common/api/index.ts";

const EmptyResponse: ResponseSchema<void> = {
  parse: () => undefined,
};

export interface SwitcherApi {
  listAccounts(): Promise<readonly DeviceAccount[]>;
  refreshAccounts(): Promise<readonly DeviceAccount[]>;
  listWorkspaces(index: number, userId: UserId): Promise<readonly WorkspaceSummary[]>;
  createWorkspace(account: number, userId: UserId, name: string): Promise<WorkspaceSummary>;
  signOut(account: number, userId: UserId): Promise<void>;
}

export interface LoadedAccount {
  account: DeviceAccount;
  workspaces: readonly WorkspaceSummary[];
  status: "ready" | "error";
}

export function listAccounts(): Promise<readonly DeviceAccount[]> {
  return api().accounts.list();
}

export function refreshAccounts(): Promise<readonly DeviceAccount[]> {
  return api().accounts.refresh();
}

export async function listWorkspaces(index: number, userId: UserId): Promise<readonly WorkspaceSummary[]> {
  const res = await api().client.get("/api/v1/workspaces", WorkspacesResponse, { account: index, userId });
  return res.workspaces;
}

export async function loadAccounts(): Promise<LoadedAccount[]> {
  const accounts = await listAccounts();
  return Promise.all(
    accounts.map(async (account): Promise<LoadedAccount> => {
      try {
        const workspaces = await listWorkspaces(account.index, account.userId);
        return { account, workspaces, status: "ready" };
      } catch {
        return { account, workspaces: [], status: "error" };
      }
    }),
  );
}

export async function createWorkspace(account: number, userId: UserId, name: string): Promise<WorkspaceSummary> {
  const res = await requireOnline(
    api().gateway.mutate(
      {
        kind: "workspace.create",
        method: "POST",
        path: "/api/v1/workspaces",
        body: { name },
        account,
        userId,
      },
      CreateWorkspaceResponse,
    ),
  );
  return res.workspace;
}

export function signOut(account: number, userId: UserId): Promise<void> {
  return api().client.send("POST", "/api/v1/me/sign-out", {}, EmptyResponse, { account, userId });
}

export const switcherApi: SwitcherApi = {
  listAccounts,
  refreshAccounts,
  listWorkspaces,
  createWorkspace,
  signOut,
};
