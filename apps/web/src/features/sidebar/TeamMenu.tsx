import { useState } from "react";
import type { ReactElement } from "react";
import type { TeamRef } from "@tn/core/contracts";
import { activeWorkspace, navigate, useLocation, workspacePath } from "../../common/routing/index.ts";
import { ConfirmDialog, IconCompose, IconMore, IconSettings, IconTrash, Menu, MenuItem, MenuSeparator, Popover, useAnchor } from "../../common/ui/index.ts";
import { useAccountStore } from "../account/index.ts";
import { DeleteTeamDialog } from "../settings/index.ts";
import { sidebarActions } from "./store.ts";

/** The teamspace row's "…" menu. */
export function TeamMenu({
  team,
  anchor = null,
  onAnchorClose,
}: {
  team: TeamRef;
  /** Set by a right-click on the team row; opens the same menu there. */
  anchor?: HTMLElement | null;
  onAnchorClose?: () => void;
}): ReactElement {
  const { pathname } = useLocation();
  const menu = useAnchor();
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const workspace = activeWorkspace(pathname);
  const isDefault = useAccountStore((s) => s.workspace?.teams.find((t) => t.id === team.id)?.isDefault === true);
  const shown = menu.anchor ?? anchor;
  const close = (): void => {
    menu.close();
    onAnchorClose?.();
  };
  const openSettings = (): void => {
    close();
    if (workspace !== null) navigate(workspacePath(workspace, "settings/teams"));
  };
  return (
    <>
      <button type="button" className="icon-btn sb-new-page" title={`Actions for ${team.name}`} aria-label={`Actions for ${team.name}`} onClick={menu.toggle}>
        <IconMore size={14} />
      </button>
      {shown !== null && (
        <Popover anchor={shown} onClose={close} width={220} align="start">
          <Menu>
            <MenuItem onSelect={openSettings}>
              <IconCompose size={15} />
              <span>Rename teamspace</span>
            </MenuItem>
            <MenuItem onSelect={openSettings}>
              <IconSettings size={15} />
              <span>Teamspace settings</span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              danger
              onSelect={() => {
                close();
                setLeaving(true);
              }}
            >
              <IconTrash size={15} />
              <span>Leave teamspace</span>
            </MenuItem>
            {!isDefault && (
              <MenuItem
                danger
                onSelect={() => {
                  close();
                  setDeleting(true);
                }}
              >
                <IconTrash size={15} />
                <span>Delete teamspace</span>
              </MenuItem>
            )}
          </Menu>
        </Popover>
      )}
      {leaving && (
        <ConfirmDialog
          title={`Leave ${team.name}?`}
          description="Its pages will no longer show in your sidebar."
          danger
          confirmLabel="Leave"
          onCancel={() => setLeaving(false)}
          onConfirm={() => {
            setLeaving(false);
            void sidebarActions.leaveTeam(team.id);
          }}
        />
      )}
      {deleting && (
        <DeleteTeamDialog
          team={{ id: team.id, name: team.name }}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  );
}
