import { CollabAwarenessUser } from "@tn/core/contracts";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import type { Awareness } from "y-protocols/awareness";
import "./CollabChrome.css";

/** Other collaborators, one per user id; names are as the server stamped them. */
export function presentUsers(awareness: Awareness): CollabAwarenessUser[] {
  const seen = new Map<string, CollabAwarenessUser>();
  for (const [clientId, state] of awareness.getStates()) {
    if (clientId === awareness.clientID) continue;
    const parsed = CollabAwarenessUser.safeParse(state.user);
    if (parsed.success && !seen.has(parsed.data.id)) seen.set(parsed.data.id, parsed.data);
  }
  return [...seen.values()];
}

function initial(name: string): string {
  return (name.trim().charAt(0) || "?").toUpperCase();
}

export function PresenceBar({ awareness }: { awareness: Awareness }): ReactElement | null {
  const [users, setUsers] = useState<CollabAwarenessUser[]>(() => presentUsers(awareness));
  useEffect(() => {
    const update = (): void => setUsers(presentUsers(awareness));
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [awareness]);
  // The page's own editor shows presence in the top bar; elsewhere (side peek) it overlays the editor's corner.
  const [marker, setMarker] = useState<HTMLSpanElement | null>(null);
  const topbar = marker === null || marker.closest(".peek") !== null ? null : document.querySelector(".topbar__actions");
  if (users.length === 0) return null;
  const list = (
    <ul className={topbar === null ? "presence-bar presence-bar--overlay" : "presence-bar"} aria-label="People on this page">
      {users.map((user) => (
        <li key={user.id} className="presence-avatar" style={{ background: user.color }} title={user.name}>
          {initial(user.name)}
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <span ref={setMarker} hidden />
      {marker === null ? null : topbar === null ? list : createPortal(list, topbar)}
    </>
  );
}
