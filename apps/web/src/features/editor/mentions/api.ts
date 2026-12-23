import {
  MENTIONABLE_MAX,
  MentionableResponse,
  type MentionableUser,
} from "@tn/core/contracts";
import { api } from "../../../common/api/index.ts";
import { accountStore } from "../../account/index.ts";
import { loadMembers, memberScope, rememberMembers, type MemberScope } from "../../people/index.ts";
import { debounceLatest } from "./debounce.ts";

export const MENTION_DEBOUNCE_MS = 150;
const MENTION_QUERY_MAX = 64;
const RECENT_PAGES_MAX = 20;

export type MentionSearch = ((query: string) => Promise<MentionableUser[]>) & {
  /** The page being edited; the page list leaves it out. */
  pageId?: string;
};

// Pages edited in this session, newest first: the order of the page list in the @ menu.
let visited: readonly string[] = [];

export function recentPageIds(): readonly string[] {
  return visited;
}

export function mentionableUrl(pageId: string, query: string): string {
  return `/api/v1/comments/mentionable?${new URLSearchParams({ pageId, q: query }).toString()}`;
}

/**
 * Page readers matching an @ query: one request per pause in typing. An empty query lists the workspace members
 * (the mentionable endpoint needs at least one character).
 */
export function createMentionSearch(opts: { account: number; pageId: string }): MentionSearch {
  visited = [opts.pageId, ...visited.filter((id) => id !== opts.pageId)].slice(0, RECENT_PAGES_MAX);
  /** The store's scope, only while it belongs to the account this search was created for. */
  const ownScope = (): MemberScope | null => {
    const scope = memberScope(accountStore.getState());
    return scope?.account === opts.account ? scope : null;
  };
  const fetchUsers = async (query: string): Promise<MentionableUser[]> => {
    const q = query.slice(0, MENTION_QUERY_MAX);
    if (q.length === 0) {
      const scope = ownScope();
      return scope === null ? [] : (await loadMembers(scope)).slice(0, MENTIONABLE_MAX);
    }
    const res = await api().client.get(mentionableUrl(opts.pageId, q), MentionableResponse, {
      account: opts.account,
    });
    const scope = ownScope();
    if (scope !== null) rememberMembers(scope, res.users);
    return res.users;
  };
  return Object.assign(debounceLatest(fetchUsers, MENTION_DEBOUNCE_MS), { pageId: opts.pageId });
}
