import type {
  CreateTeamRequest,
  DeleteTeamRequest,
  TeamId,
  TeamJoinRequest,
  TeamListItem,
  TeamMember,
  UpdateTeamRequest,
  UserId,
} from "@tn/core/contracts";
import { teamsApi, type TeamsApi, type TeamsContext } from "./api.ts";
import {
  applyAddedMember,
  applyApprovedRequest,
  applyJoinOutcome,
  applyRemovedMember,
  applyRemovedTeam,
  applyUpdatedMemberRole,
  canManageTeam,
  initialTeamsState,
  toTeamsErrorMessage,
  type TeamMemberRoleInput,
  type TeamsState,
} from "./state.ts";

export { canManageTeam, type TeamsState };

export interface TeamsStore {
  getState(): TeamsState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: TeamsContext | null): void;
    load(ctx?: TeamsContext): Promise<void>;
    /** Re-reads the lists behind the shown ones (no skeleton), after our access changed elsewhere. */
    refresh(): Promise<void>;
    selectTeam(teamId: TeamId | null, ctx?: TeamsContext): Promise<void>;
    createTeam(input: CreateTeamRequest, ctx?: TeamsContext): Promise<TeamListItem>;
    updateTeam(teamId: TeamId, patch: UpdateTeamRequest, ctx?: TeamsContext): Promise<TeamListItem>;
    /** Deletes a teamspace, moving its pages to another teamspace or to the caller's Trash. */
    removeTeam(teamId: TeamId, body: DeleteTeamRequest, ctx?: TeamsContext): Promise<void>;
    addMember(input: TeamMemberRoleInput, ctx?: TeamsContext): Promise<TeamMember>;
    updateMemberRole(input: TeamMemberRoleInput, ctx?: TeamsContext): Promise<TeamMember>;
    removeMember(input: { teamId: TeamId; userId: UserId }, ctx?: TeamsContext): Promise<void>;
    joinTeam(teamId: TeamId, ctx?: TeamsContext): Promise<void>;
    approveRequest(input: { teamId: TeamId; userId: UserId }, ctx?: TeamsContext): Promise<void>;
    denyRequest(input: { teamId: TeamId; userId: UserId }, ctx?: TeamsContext): Promise<void>;
    clearError(): void;
    reset(): void;
  };
}

interface StoreInternals {
  api: TeamsApi;
  listeners: Set<() => void>;
  state: TeamsState;
  ctx: TeamsContext | null;
  loadSeq: number;
  detailsSeq: number;
}

function setState(internals: StoreInternals, patch: Partial<TeamsState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

function requireCtx(internals: StoreInternals, override?: TeamsContext): TeamsContext {
  const ctx = override ?? internals.ctx;
  if (ctx === null) throw new Error("Teams store has no active workspace context");
  return ctx;
}

async function withErrorCapture<T>(internals: StoreInternals, run: () => Promise<T>): Promise<T> {
  setState(internals, { error: null });
  try {
    return await run();
  } catch (err) {
    setState(internals, { error: toTeamsErrorMessage(err) });
    throw err;
  }
}

async function runLoad(internals: StoreInternals, override?: TeamsContext, quiet = false): Promise<void> {
  const ctx = requireCtx(internals, override);
  internals.ctx = ctx;
  const seq = ++internals.loadSeq;
  if (!quiet) setState(internals, { loading: true, error: null });
  try {
    const [teams, workspaceMembers] = await Promise.all([
      internals.api.listTeams(ctx),
      internals.api.listWorkspaceMembers(ctx),
    ]);
    if (seq !== internals.loadSeq) return;
    const me = workspaceMembers.find((m) => m.userId === ctx.userId);
    // Personal teams are the user's Private section, not teamspaces to manage here.
    const teamspaces = teams.filter((t) => t.kind !== "personal");
    setState(internals, { teams: teamspaces, workspaceMembers, myWorkspaceRole: me?.role ?? null, loading: false });
  } catch (err) {
    if (seq !== internals.loadSeq) return;
    setState(internals, quiet ? { loading: false } : { loading: false, error: toTeamsErrorMessage(err) });
  }
}

async function runSelectTeam(internals: StoreInternals, teamId: TeamId | null, override?: TeamsContext): Promise<void> {
  setState(internals, { selectedTeamId: teamId, error: null });
  if (teamId === null) return;
  const ctx = requireCtx(internals, override);
  const team = internals.state.teams.find((t) => t.id === teamId);
  const seq = ++internals.detailsSeq;
  setState(internals, { detailsLoading: true });
  try {
    const fetchReqs = team !== undefined && team.visibility === "closed" && canManageTeam(team, internals.state.myWorkspaceRole);
    const [members, requests] = await Promise.all([
      internals.api.listTeamMembers(ctx, teamId),
      fetchReqs ? internals.api.listJoinRequests(ctx, teamId) : Promise.resolve<readonly TeamJoinRequest[]>([]),
    ]);
    if (seq !== internals.detailsSeq) return;
    setState(internals, {
      detailsLoading: false,
      membersByTeam: { ...internals.state.membersByTeam, [teamId]: members },
      requestsByTeam: { ...internals.state.requestsByTeam, [teamId]: requests },
    });
  } catch (err) {
    if (seq !== internals.detailsSeq) return;
    setState(internals, { detailsLoading: false, error: toTeamsErrorMessage(err) });
  }
}

function buildMemberActions(
  internals: StoreInternals,
): Pick<TeamsStore["actions"], "addMember" | "updateMemberRole" | "removeMember" | "joinTeam" | "approveRequest" | "denyRequest"> {
  return {
    addMember: (input, ctx) =>
      withErrorCapture(internals, async () => {
        const active = requireCtx(internals, ctx);
        const member = await internals.api.addTeamMember(active, {
          teamId: input.teamId,
          body: { userId: input.userId, role: input.role },
        });
        setState(internals, applyAddedMember(internals.state, { teamId: input.teamId, member, selfUserId: active.userId }));
        return member;
      }),
    updateMemberRole: (input, ctx) =>
      withErrorCapture(internals, async () => {
        const active = requireCtx(internals, ctx);
        const member = await internals.api.updateTeamMemberRole(active, input);
        setState(internals, applyUpdatedMemberRole(internals.state, { teamId: input.teamId, member, selfUserId: active.userId }));
        return member;
      }),
    removeMember: (input, ctx) =>
      withErrorCapture(internals, async () => {
        const active = requireCtx(internals, ctx);
        await internals.api.removeTeamMember(active, input);
        setState(internals, applyRemovedMember(internals.state, { ...input, selfUserId: active.userId }));
      }),
    joinTeam: (teamId, ctx) =>
      withErrorCapture(internals, async () => {
        const res = await internals.api.joinTeam(requireCtx(internals, ctx), teamId);
        setState(internals, { teams: applyJoinOutcome(internals.state.teams, teamId, res.status) });
      }),
    approveRequest: (input, ctx) =>
      withErrorCapture(internals, async () => {
        await internals.api.approveJoinRequest(requireCtx(internals, ctx), input);
        setState(internals, applyApprovedRequest(internals.state, input));
      }),
    denyRequest: (input, ctx) =>
      withErrorCapture(internals, async () => {
        await internals.api.denyJoinRequest(requireCtx(internals, ctx), input);
        const prev = internals.state.requestsByTeam[input.teamId] ?? [];
        setState(internals, {
          requestsByTeam: { ...internals.state.requestsByTeam, [input.teamId]: prev.filter((r) => r.userId !== input.userId) },
        });
      }),
  };
}

function buildActions(internals: StoreInternals): TeamsStore["actions"] {
  return {
    ...buildMemberActions(internals),
    setContext: (ctx) => {
      internals.ctx = ctx;
    },
    load: (ctx) => runLoad(internals, ctx),
    refresh: async () => {
      if (internals.ctx !== null) await runLoad(internals, internals.ctx, true);
    },
    selectTeam: (teamId, ctx) => runSelectTeam(internals, teamId, ctx),
    createTeam: (input, ctx) =>
      withErrorCapture(internals, async () => {
        const team = await internals.api.createTeam(requireCtx(internals, ctx), input);
        setState(internals, { teams: [...internals.state.teams, team] });
        return team;
      }),
    updateTeam: (teamId, patch, ctx) =>
      withErrorCapture(internals, async () => {
        const updated = await internals.api.updateTeam(requireCtx(internals, ctx), { teamId, patch });
        setState(internals, { teams: internals.state.teams.map((t) => (t.id === updated.id ? updated : t)) });
        return updated;
      }),
    removeTeam: (teamId, body, ctx) =>
      withErrorCapture(internals, async () => {
        await internals.api.removeTeam(requireCtx(internals, ctx), { teamId, body });
        setState(internals, applyRemovedTeam(internals.state, teamId));
      }),
    clearError: () => setState(internals, { error: null }),
    reset: () => {
      internals.ctx = null;
      internals.loadSeq += 1;
      internals.detailsSeq += 1;
      setState(internals, initialTeamsState());
    },
  };
}

export function createTeamsStore(opts: { api?: TeamsApi } = {}): TeamsStore {
  const internals: StoreInternals = {
    api: opts.api ?? teamsApi,
    listeners: new Set(),
    state: initialTeamsState(),
    ctx: null,
    loadSeq: 0,
    detailsSeq: 0,
  };

  return {
    getState: () => internals.state,
    subscribe: (listener) => {
      internals.listeners.add(listener);
      return () => {
        internals.listeners.delete(listener);
      };
    },
    actions: buildActions(internals),
  };
}

export const teamsStore = createTeamsStore();
export const teamsActions = teamsStore.actions;
