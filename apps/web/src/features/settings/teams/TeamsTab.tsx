import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import type { Member, TeamJoinRequest, TeamListItem, TeamMember, UserId, WorkspaceRole } from "@tn/core/contracts";
import { getSocket } from "../../../common/realtime/index.ts";
import { useLocation } from "../../../common/routing/index.ts";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import { useAccount } from "../../account/index.ts";
import { OfflineNotice } from "../OfflineNotice.tsx";
import { isOfflineLoad, settingsErrorText } from "../offlineError.ts";
import { SettingsBanner } from "../SettingRow.tsx";
import { CreateTeamDialog } from "./components/CreateTeamDialog.tsx";
import { DeleteTeamDialog } from "./components/DeleteTeamDialog.tsx";
import { JoinRequests } from "./components/JoinRequests.tsx";
import { TeamDialog, type TeamDialogValues } from "./components/TeamDialog.tsx";
import { TeamMembers } from "./components/TeamMembers.tsx";
import { TeamRow } from "./components/TeamRow.tsx";
import { canManageTeam, teamsActions, teamsStore } from "./store.ts";
import { useTeamsStore } from "./useStore.ts";
import "./Teams.css";

type DialogState =
  | { kind: "closed" }
  | { kind: "create" }
  | { kind: "edit"; team: TeamListItem }
  | { kind: "delete"; team: TeamListItem };

interface DetailPanelProps {
  team: TeamListItem;
  members: readonly TeamMember[];
  requests: readonly TeamJoinRequest[];
  workspaceMembers: readonly Member[];
  userId: UserId;
  canManage: boolean;
  loading: boolean;
}

function renderTeamDetail(p: DetailPanelProps): ReactElement {
  return (
    <div className="teams__detail">
      <h3 className="teams__detail-title">{p.team.name}</h3>
      {p.loading ? (
        <Skeleton label="Loading teamspace details" />
      ) : (
        <>
          <TeamMembers
            members={p.members}
            workspaceMembers={p.workspaceMembers}
            currentUserId={p.userId}
            canManage={p.canManage}
            onAdd={async (uid, role) => {
              await teamsActions.addMember({ teamId: p.team.id, userId: uid, role });
            }}
            onChangeRole={async (uid, role) => {
              await teamsActions.updateMemberRole({ teamId: p.team.id, userId: uid, role });
            }}
            onRemove={(uid) => teamsActions.removeMember({ teamId: p.team.id, userId: uid })}
          />
          {p.team.visibility === "closed" && p.canManage && (
            <JoinRequests
              requests={p.requests}
              onApprove={(uid) => teamsActions.approveRequest({ teamId: p.team.id, userId: uid })}
              onDeny={(uid) => teamsActions.denyRequest({ teamId: p.team.id, userId: uid })}
            />
          )}
        </>
      )}
    </div>
  );
}

function renderTeamsList(opts: {
  loading: boolean;
  teams: readonly TeamListItem[];
  selectedTeamId: TeamListItem["id"] | null;
  myWorkspaceRole: WorkspaceRole | null;
  onSelect: (id: TeamListItem["id"]) => void;
  onEdit: (team: TeamListItem) => void;
  onDelete: (team: TeamListItem) => void;
  onJoin: (id: TeamListItem["id"]) => void;
  onCreate: () => void;
}): ReactElement {
  if (opts.loading) return <Skeleton label="Loading teamspaces" />;
  if (opts.teams.length === 0) {
    return (
      <div className="teams__empty">
        <p>No teamspaces yet.</p>
        <button type="button" className="settings-btn" onClick={opts.onCreate}>
          New teamspace
        </button>
      </div>
    );
  }
  return (
    <ul className="teams__list">
      {opts.teams.map((team) => (
        <TeamRow
          key={team.id}
          team={team}
          selected={team.id === opts.selectedTeamId}
          canManage={canManageTeam(team, opts.myWorkspaceRole)}
          onSelect={opts.onSelect}
          onEdit={opts.onEdit}
          onDelete={opts.onDelete}
          onJoin={opts.onJoin}
        />
      ))}
    </ul>
  );
}

/** A list that never loaded gets a retry; a failed action can only be dismissed. */
function TeamsNotice({ error, loadFailed }: { error: string | null; loadFailed: boolean }): ReactElement | null {
  if (error === null) return null;
  if (loadFailed) return <SettingsBanner onRetry={() => void teamsActions.load()}>{settingsErrorText(error)}</SettingsBanner>;
  return (
    <div className="teams__error" role="alert">
      <span>{settingsErrorText(error)}</span>
      <button type="button" className="teams__error-dismiss" onClick={() => teamsActions.clearError()}>
        Dismiss
      </button>
    </div>
  );
}

/**
 * Whether the list load itself failed. Action failures share `error` with the load, so only a
 * workspace whose list never loaded counts (and offers Retry).
 */
function useLoadFailed(
  workspaceId: string,
  { loading, error, count }: { loading: boolean; error: string | null; count: number },
): boolean {
  const [wasLoading, setWasLoading] = useState(loading);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (loading !== wasLoading) {
    setWasLoading(loading);
    if (!loading && error === null) setLoadedFor(workspaceId);
  }
  return error !== null && !loading && loadedFor !== workspaceId && count === 0;
}

/**
 * `?team=` (an Inbox notice about a team) opens that team once the list has it, then brings its
 * join requests into view. Only the linked team's detail counts: on a new link, the commit that
 * selects it still shows the previous team, so the load flag is read from the store, not the render.
 */
function useLinkedTeam(root: RefObject<HTMLDivElement | null>, teams: readonly TeamListItem[], selectedTeamId: string | null): void {
  const wanted = new URLSearchParams(useLocation().search).get("team");
  const linked = teams.find((t) => t.id === wanted)?.id ?? null;
  const revealed = useRef<string | null>(null);

  useEffect(() => {
    revealed.current = null;
    if (linked !== null) void teamsActions.selectTeam(linked);
  }, [linked]);

  useEffect(() => {
    if (linked === null || selectedTeamId !== linked || revealed.current === linked) return;
    if (teamsStore.getState().detailsLoading) return;
    const requests = root.current?.querySelector(".join-requests");
    if (requests === null || requests === undefined) return;
    revealed.current = linked;
    requests.scrollIntoView({ block: "nearest" });
  });
}

/** Settings → Teamspaces tab: list, create/edit, join/request, members, and join requests. */
export function TeamsTab(): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const teams = useTeamsStore((s) => s.teams);
  const workspaceMembers = useTeamsStore((s) => s.workspaceMembers);
  const myWorkspaceRole = useTeamsStore((s) => s.myWorkspaceRole);
  const selectedTeamId = useTeamsStore((s) => s.selectedTeamId);
  const membersByTeam = useTeamsStore((s) => s.membersByTeam);
  const requestsByTeam = useTeamsStore((s) => s.requestsByTeam);
  const loading = useTeamsStore((s) => s.loading);
  const detailsLoading = useTeamsStore((s) => s.detailsLoading);
  const error = useTeamsStore((s) => s.error);

  const [dialog, setDialog] = useState<DialogState>({ kind: "closed" });
  const [submitting, setSubmitting] = useState(false);

  const loadFailed = useLoadFailed(workspace.id, { loading, error, count: teams.length });

  useEffect(() => {
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    teamsActions.setContext(ctx);
    void teamsActions.load(ctx);
    // A join request approved or denied while this tab is open resets the socket.
    const off = getSocket(accountIndex, userId, workspace.id).onReset(() => void teamsActions.refresh());
    return () => {
      off();
      teamsActions.reset();
    };
  }, [accountIndex, userId, workspace.id]);

  const selectedTeam = teams.find((t) => t.id === selectedTeamId) ?? null;
  const rootRef = useRef<HTMLDivElement>(null);
  useLinkedTeam(rootRef, teams, selectedTeamId);

  async function handleDialogSubmit(values: TeamDialogValues): Promise<void> {
    setSubmitting(true);
    try {
      if (dialog.kind === "edit") {
        await teamsActions.updateTeam(dialog.team.id, {
          name: values.name,
          icon: values.icon,
          visibility: values.visibility,
        });
      }
      setDialog({ kind: "closed" });
    } catch {
      // The store holds the error for the tab's notice; the dialog stays open for another try.
    } finally {
      setSubmitting(false);
    }
  }

  // A failed details load writes the same code: only a missing list replaces the tab.
  if (isOfflineLoad(error) && teams.length === 0) {
    return (
      <div className="teams">
        <OfflineNotice onRetry={() => void teamsActions.load()} />
      </div>
    );
  }
  const openCreate = (): void => setDialog({ kind: "create" });

  return (
    <div ref={rootRef} className="teams">
      <TeamsNotice error={error} loadFailed={loadFailed} />
      {!loadFailed && renderTeamsList({
        loading,
        teams,
        selectedTeamId,
        myWorkspaceRole,
        onSelect: (id) => void teamsActions.selectTeam(id),
        onEdit: (t) => setDialog({ kind: "edit", team: t }),
        onDelete: (t) => setDialog({ kind: "delete", team: t }),
        onJoin: (id) => void teamsActions.joinTeam(id),
        onCreate: openCreate,
      })}
      {selectedTeam !== null &&
        renderTeamDetail({
          team: selectedTeam,
          members: membersByTeam[selectedTeam.id] ?? [],
          requests: requestsByTeam[selectedTeam.id] ?? [],
          workspaceMembers,
          userId,
          canManage: canManageTeam(selectedTeam, myWorkspaceRole),
          loading: detailsLoading,
        })}
      {dialog.kind === "create" && <CreateTeamDialog onClose={() => setDialog({ kind: "closed" })} />}
      {dialog.kind === "edit" && (
        <TeamDialog
          mode="edit"
          initial={dialog.team}
          busy={submitting}
          onSubmit={handleDialogSubmit}
          onClose={() => setDialog({ kind: "closed" })}
        />
      )}
      {dialog.kind === "delete" && (
        <DeleteTeamDialog team={dialog.team} onClose={() => setDialog({ kind: "closed" })} />
      )}
    </div>
  );
}
