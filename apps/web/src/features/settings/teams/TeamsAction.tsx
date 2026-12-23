import { useState, type ReactElement } from "react";
import { CreateTeamDialog } from "./components/CreateTeamDialog.tsx";
import { useTeamsStore } from "./useStore.ts";

/** The Teamspaces section's header action. Hidden over an empty list: its empty state carries the button. */
export function TeamsAction(): ReactElement {
  const hidden = useTeamsStore((s) => !s.loading && s.teams.length === 0);
  const [open, setOpen] = useState(false);
  return (
    <>
      {!hidden && (
        <button
          type="button"
          className="settings-btn settings-btn--primary settings-section__action teams__create-btn"
          onClick={() => setOpen(true)}
        >
          New teamspace
        </button>
      )}
      {open && <CreateTeamDialog onClose={() => setOpen(false)} />}
    </>
  );
}
