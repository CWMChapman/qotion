import type { WorkspaceId, WorkspaceSummary } from "@tn/core/contracts";
import type { ReactElement } from "react";

export interface WorkspacePickerProps {
  workspaces: readonly WorkspaceSummary[];
  selectedIds: readonly WorkspaceId[];
  disabled: boolean;
  onToggle: (id: WorkspaceId) => void;
}

/** Checkbox list allowing the user to select one or more workspaces to grant to the client. */
export function WorkspacePicker({
  workspaces,
  selectedIds,
  disabled,
  onToggle,
}: WorkspacePickerProps): ReactElement {
  if (workspaces.length === 0) {
    return <p className="oauth-consent__empty">No workspaces available.</p>;
  }

  return (
    <div>
      <p className="oauth-consent__section-label">Workspaces</p>
      <ul className="oauth-consent__list">
        {workspaces.map((ws) => {
          const checked = selectedIds.includes(ws.id);
          return (
            <li key={ws.id} className="oauth-consent__item">
              <label className="oauth-consent__option">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onToggle(ws.id)}
                />
                <span>{ws.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
