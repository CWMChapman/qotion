import type { QueryContext } from "@tn/core/domain";
import { accountStore } from "../account/index.ts";
import { loadMembers, memberNames, memberScope, membersVersion } from "../people/index.ts";
import { relatedTitles, relatedVersion } from "./relatedRefs.ts";

let cached: { key: string; ctx: QueryContext } | undefined;

/** Today's query context, one per minute (and per member list); the store's selectors take it per call. */
export function queryContext(): QueryContext {
  const now = new Date();
  const account = accountStore.getState();
  // No signed-in user yet: dates still work, "me" and people names do not.
  const scope = account.current?.user === undefined ? null : memberScope(account);
  const key = `${Math.floor(now.getTime() / 60_000)}:${scope?.userId ?? ""}:${scope?.workspaceId ?? ""}:${membersVersion()}:${relatedVersion()}`;
  if (cached?.key !== key) {
    // Sorting by a person needs names even when no chip is on screen. One shared fetch; a failure is retried later.
    if (scope !== null) void loadMembers(scope).catch(() => undefined);
    cached = {
      key,
      ctx: {
        now,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        weekStart: 1,
        related: relatedTitles(),
        ...(scope === null ? {} : { me: scope.userId, people: memberNames(scope) }),
      },
    };
  }
  return cached.ctx;
}
