import { useState } from "react";
import type { FormEvent, ReactElement } from "react";
import type { TeamVisibility } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { Popover } from "../../common/ui/index.ts";
import { sidebarActions } from "./store.ts";
import "./CreateTeamPopover.css";

export interface CreateTeamPopoverProps {
  anchor: HTMLElement | null;
  onClose: () => void;
}

const VISIBILITIES: ReadonlyArray<{ value: TeamVisibility; label: string }> = [
  { value: "open", label: "Open (anyone in workspace)" },
  { value: "closed", label: "Closed (request to join)" },
  { value: "private", label: "Private (invite only)" },
];

function parseVisibility(raw: string): TeamVisibility {
  if (raw === "open" || raw === "closed" || raw === "private") return raw;
  return "open";
}

/** Inline popover form to create a new teamspace from the sidebar Teamspaces header. */
export function CreateTeamPopover({ anchor, onClose }: CreateTeamPopoverProps): ReactElement {
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<TeamVisibility>("open");
  const [busy, setBusy] = useState(false);

  const mobile = useIsMobile();
  const trimmed = name.trim();

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (trimmed.length === 0 || busy) return;
    setBusy(true);
    void sidebarActions
      .createTeam({ name: trimmed, visibility })
      .then((created) => {
        if (created !== null) onClose();
      })
      .finally(() => setBusy(false));
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={260} align="start" className="create-team-popover">
      <form className="create-team-popover__form" onSubmit={handleSubmit}>
        <div className="create-team-popover__heading">New teamspace</div>
        <label className="create-team-popover__field">
          <span className="create-team-popover__label">Name</span>
          <input
            type="text"
            className="create-team-popover__input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Engineering"
            maxLength={80}
            required
            autoFocus={!mobile}
          />
        </label>
        <label className="create-team-popover__field">
          <span className="create-team-popover__label">Visibility</span>
          <select
            className="create-team-popover__select"
            value={visibility}
            onChange={(event) => setVisibility(parseVisibility(event.target.value))}
          >
            {VISIBILITIES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <div className="create-team-popover__actions">
          <button type="button" className="create-team-popover__btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="create-team-popover__btn create-team-popover__btn--primary"
            disabled={busy || trimmed.length === 0}
          >
            Create
          </button>
        </div>
      </form>
    </Popover>
  );
}
