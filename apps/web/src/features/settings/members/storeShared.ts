import { ApiError } from "../../../common/api/index.ts";
import type { MembersApi } from "./api.ts";
import type { MembersContext, MembersState } from "./storeTypes.ts";

export interface StoreInternals {
  api: MembersApi;
  listeners: Set<() => void>;
  state: MembersState;
  ctx: MembersContext | null;
  requestSeq: number;
}

export function setState(internals: StoreInternals, patch: Partial<MembersState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "LAST_OWNER") return "Cannot change or remove the last workspace owner.";
    if (err.code === "ROLE_NOT_ALLOWED") return "You cannot assign or modify that role.";
    if (err.status === 403) return err.message || "You do not have permission for this action.";
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return "Request failed";
}

export function withoutId<T extends string>(ids: readonly T[], target: T): T[] {
  return ids.filter((id) => id !== target);
}

export function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  return [...items.slice(0, index), item, ...items.slice(index)];
}
