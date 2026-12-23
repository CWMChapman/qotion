import type { UserId } from "@tn/core/contracts";

export interface ReadCache {
  get(key: { userId: UserId; path: string }): Promise<unknown | undefined>;
  put(key: { userId: UserId; path: string }, value: unknown): Promise<void>;
  drop?(key: { userId: UserId; path: string }): Promise<void>;
}
