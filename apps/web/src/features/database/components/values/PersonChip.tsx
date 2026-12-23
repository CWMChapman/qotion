import { useEffect, useState } from "react";
import { useAccountStore } from "../../../account/index.ts";
import { loadMember, loadMembers, memberScope, useMemberName } from "../../../people/index.ts";
import "./PersonChip.css";

/** A person value: initial avatar and name. Someone who is not a member of the workspace reads as "Unknown user". */
export function PersonChip({ userId }: { userId: string }) {
  const name = useMemberName(userId);
  const looked = useLookupSettled(userId);
  // Blank until this id has been looked up, so a member never flashes as unknown.
  const label = name ?? (looked ? "Unknown user" : "");
  return (
    <span className="person-chip">
      <span className="person-chip__avatar" aria-hidden>
        {(name ?? "?").trim().charAt(0).toUpperCase()}
      </span>
      <span className="person-chip__name">{label}</span>
    </span>
  );
}

/** True once the full member list has been fetched for this id. A partly filled list (from the `@` menu) does not count. */
function useLookupSettled(userId: string): boolean {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const scope = memberScope({ current, workspace });
  const key = scope === null ? null : `${scope.userId}:${scope.workspaceId}:${userId}`;
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const target = memberScope({ current, workspace });
    if (target === null) return;
    let live = true;
    // The second call waits for a refetch that another label for this id may still have running.
    void loadMember(target, userId)
      .then(() => loadMembers(target))
      .then(() => {
        if (live) setSettled(`${target.userId}:${target.workspaceId}:${userId}`);
      })
      // On failure the label stays blank; the next mount retries.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [current, workspace, userId]);
  return key !== null && settled === key;
}
