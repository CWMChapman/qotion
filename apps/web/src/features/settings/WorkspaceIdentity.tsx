import type { ReactElement } from "react";
import { initialOf } from "../../common/text/initial.ts";
import { useAccountStore } from "../account/index.ts";
import "./WorkspaceIdentity.css";

/**
 * The open workspace's icon and name: labels the settings nav's Workspace group and heads
 * each workspace page. Read from the store, so a rename or switch shows without a reload.
 */
export function WorkspaceIdentity({ place }: { place: "nav" | "page" }): ReactElement | null {
  const workspace = useAccountStore((s) => s.workspace?.workspace ?? null);
  if (workspace === null) return null;
  return (
    <div className={`workspace-identity workspace-identity--${place}`} title={workspace.name}>
      <span className="ws-avatar workspace-identity__icon" aria-hidden="true">
        {workspace.icon || initialOf(workspace.name, "W")}
      </span>
      <span className="workspace-identity__name">{workspace.name}</span>
    </div>
  );
}
