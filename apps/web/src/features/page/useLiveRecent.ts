// Home's "Recently visited": the persisted list, without trashed or deleted pages. A browser with no visits
// yet shows the pages edited last instead.
import { useAccount } from "../account/index.ts";
import { useLiveRecents, useRecentlyEdited, useRecents } from "../search/index.ts";

export function useLiveRecent(): ReturnType<typeof useLiveRecents> & { edited: boolean; loading: boolean } {
  const { userId, workspace } = useAccount();
  const visited = useRecents(userId, workspace.id);
  const fallback = useRecentlyEdited(visited.length === 0);
  const edited = visited.length === 0;
  const live = useLiveRecents(edited ? fallback.entries : visited);
  return { entries: live.entries, checking: live.checking, edited, loading: fallback.loading };
}
