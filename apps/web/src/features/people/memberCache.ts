// The workspace member list, shared by mention labels, the `@` menu and the database's person values.
import { ListMembersResponse, type MentionableUser, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";
import type { AccountState } from "../account/index.ts";

export interface MemberScope {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

// One member list per signed-in user and workspace, shared by every mention label and the empty `@` menu.
const loaded = new Map<string, readonly MentionableUser[]>();
const fetched = new Set<string>();
const pending = new Map<string, Promise<readonly MentionableUser[]>>();
const refetchedFor = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

const scopeKey = (scope: MemberScope): string => `${scope.userId}:${scope.workspaceId}`;

export function subscribeMembers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function memberName(scope: MemberScope, userId: string): string | undefined {
  return loaded.get(scopeKey(scope))?.find((member) => member.id === userId)?.name;
}

/** Changes whenever any member list does, for caches built from names. */
export function membersVersion(): number {
  return version;
}

export function memberNames(scope: MemberScope): ReadonlyMap<UserId, string> {
  return new Map((loaded.get(scopeKey(scope)) ?? []).map((member) => [member.id, member.name]));
}

function store(key: string, members: readonly MentionableUser[]): void {
  loaded.set(key, members);
  version += 1;
  listeners.forEach((listener) => listener());
}

/** Anyone who can be picked can also be labelled, even if they joined after the list was fetched. */
export function rememberMembers(scope: MemberScope, users: readonly MentionableUser[]): void {
  if (users.length === 0) return;
  const key = scopeKey(scope);
  const byId = new Map((loaded.get(key) ?? []).map((member) => [member.id, member]));
  users.forEach((user) => byId.set(user.id, user));
  store(key, [...byId.values()]);
}

/**
 * The workspace's members, the signed-in user first. Fetched once unless `refresh` is set; concurrent callers share
 * a request, and a failed fetch is retried by the next caller.
 */
export function loadMembers(scope: MemberScope, refresh = false): Promise<readonly MentionableUser[]> {
  const key = scopeKey(scope);
  const running = pending.get(key);
  if (running !== undefined) return running;
  if (!refresh && fetched.has(key)) return Promise.resolve(loaded.get(key) ?? []);
  const request = (async () => {
    const res = await api().client.get(`/api/v1/workspaces/${scope.workspaceId}/members`, ListMembersResponse, {
      account: scope.account,
    });
    const members = res.members
      .map((m) => ({ id: m.userId, name: m.name, image: m.image }))
      .sort((a, b) => Number(b.id === scope.userId) - Number(a.id === scope.userId));
    fetched.add(key);
    store(key, members);
    return members;
  })().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** Loads the list for a label; an id missing from it (someone who joined since) refetches it, once per id. */
export async function loadMember(scope: MemberScope, userId: string): Promise<void> {
  await loadMembers(scope);
  const miss = `${scopeKey(scope)}:${userId}`;
  if (memberName(scope, userId) !== undefined || refetchedFor.has(miss)) return;
  refetchedFor.add(miss);
  await loadMembers(scope, true);
}

/** The scope of the open workspace, or null before the account has resolved one. */
export function memberScope(state: Pick<AccountState, "current" | "workspace">): MemberScope | null {
  if (state.current === null || state.workspace === null) return null;
  return { account: state.current.index, userId: state.current.user.userId, workspaceId: state.workspace.workspace.id };
}
