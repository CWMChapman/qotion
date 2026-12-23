import type {
  CreateInvitationRequest,
  CreateInvitationResponse,
  InvitationId,
  UserId,
  WorkspaceRole,
} from "@tn/core/contracts";
import { membersApi, type MembersApi } from "./api.ts";
import { runCreateInvitation, runGetInviteLink, runRevokeInvitation } from "./invitationActions.ts";
import { insertAt, setState, toErrorMessage, withoutId, type StoreInternals } from "./storeShared.ts";
import type { MembersContext, MembersState } from "./storeTypes.ts";

export type { MembersContext, MembersState };

export interface MembersStore {
  getState(): MembersState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: MembersContext | null): void;
    load(ctx?: MembersContext): Promise<void>;
    changeRole(targetUserId: UserId, role: WorkspaceRole, ctx?: MembersContext): Promise<void>;
    removeMember(targetUserId: UserId, ctx?: MembersContext): Promise<boolean>;
    createInvitation(input: CreateInvitationRequest, ctx?: MembersContext): Promise<CreateInvitationResponse>;
    revokeInvitation(invitationId: InvitationId, ctx?: MembersContext): Promise<void>;
    getInviteLink(invitationId: InvitationId, ctx?: MembersContext): Promise<string | null>;
    clearToast(): void;
    reset(): void;
  };
}

export interface MembersStoreOptions {
  api?: MembersApi;
}

function initialState(): MembersState {
  return {
    members: [],
    invitations: [],
    teams: [],
    loading: false,
    pendingUsers: [],
    pendingInvites: [],
    error: null,
    toast: null,
  };
}

async function loadAll(internals: StoreInternals, ctx: MembersContext): Promise<void> {
  const seq = ++internals.requestSeq;
  setState(internals, { loading: true, error: null });
  try {
    const [members, teams] = await Promise.all([
      internals.api.listMembers({ workspaceId: ctx.workspaceId, account: ctx.account }),
      internals.api.listTeams({ workspaceId: ctx.workspaceId, account: ctx.account }),
    ]);
    const self = members.find((m) => m.userId === ctx.userId);
    const canManageInvites = self?.role === "owner" || self?.role === "admin";
    const invitations = canManageInvites
      ? await internals.api.listInvitations({ workspaceId: ctx.workspaceId, account: ctx.account })
      : [];
    if (seq !== internals.requestSeq) return;
    // A personal team is private to its owner and is never a teamspace an invite can target.
    const teamspaces = teams.filter((t) => t.kind !== "personal");
    setState(internals, { members, teams: teamspaces, invitations, loading: false, error: null });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    setState(internals, { loading: false, error: toErrorMessage(err) });
  }
}

async function runChangeRole(opts: {
  internals: StoreInternals;
  targetUserId: UserId;
  role: WorkspaceRole;
  explicitCtx?: MembersContext;
}): Promise<void> {
  const { internals, targetUserId, role, explicitCtx } = opts;
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) return;
  const previous = internals.state.members;
  const target = previous.find((m) => m.userId === targetUserId);
  if (target === undefined || target.role === role) return;

  setState(internals, {
    members: previous.map((m) => (m.userId === targetUserId ? { ...m, role } : m)),
    pendingUsers: [...internals.state.pendingUsers, targetUserId],
    toast: null,
  });
  try {
    const updated = await internals.api.updateMemberRole({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      userId: ctx.userId,
      targetUserId,
      role,
    });
    setState(internals, {
      members: internals.state.members.map((m) => (m.userId === targetUserId ? updated : m)),
      pendingUsers: withoutId(internals.state.pendingUsers, targetUserId),
    });
  } catch (err) {
    setState(internals, {
      members: internals.state.members.map((m) => (m.userId === targetUserId ? target : m)),
      pendingUsers: withoutId(internals.state.pendingUsers, targetUserId),
      toast: toErrorMessage(err),
    });
  }
}

async function runRemoveMember(
  internals: StoreInternals,
  targetUserId: UserId,
  explicitCtx?: MembersContext,
): Promise<boolean> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) return false;
  const index = internals.state.members.findIndex((m) => m.userId === targetUserId);
  const removed = index >= 0 ? internals.state.members[index] : undefined;
  if (removed === undefined) return false;

  setState(internals, {
    members: internals.state.members.filter((m) => m.userId !== targetUserId),
    pendingUsers: [...internals.state.pendingUsers, targetUserId],
    toast: null,
  });
  try {
    await internals.api.removeMember({
      workspaceId: ctx.workspaceId,
      account: ctx.account,
      userId: ctx.userId,
      targetUserId,
    });
    setState(internals, { pendingUsers: withoutId(internals.state.pendingUsers, targetUserId) });
    return true;
  } catch (err) {
    setState(internals, {
      members: insertAt(internals.state.members, index, removed),
      pendingUsers: withoutId(internals.state.pendingUsers, targetUserId),
      toast: toErrorMessage(err),
    });
    return false;
  }
}

export function createMembersStore(opts: MembersStoreOptions = {}): MembersStore {
  const internals: StoreInternals = {
    api: opts.api ?? membersApi,
    listeners: new Set<() => void>(),
    state: initialState(),
    ctx: null,
    requestSeq: 0,
  };

  return {
    getState: () => internals.state,
    subscribe(listener) {
      internals.listeners.add(listener);
      return () => internals.listeners.delete(listener);
    },
    actions: {
      setContext: (ctx) => {
        internals.ctx = ctx;
      },
      load: async (ctx) => {
        const resolved = ctx ?? internals.ctx;
        if (resolved === null) return;
        await loadAll(internals, resolved);
      },
      changeRole: (targetUserId, role, ctx) => runChangeRole({ internals, targetUserId, role, explicitCtx: ctx }),
      removeMember: (targetUserId, ctx) => runRemoveMember(internals, targetUserId, ctx),
      createInvitation: (input, ctx) => runCreateInvitation(internals, input, ctx),
      revokeInvitation: (invitationId, ctx) => runRevokeInvitation(internals, invitationId, ctx),
      getInviteLink: (invitationId, ctx) => runGetInviteLink(internals, invitationId, ctx),
      clearToast: () => setState(internals, { toast: null }),
      reset: () => {
        internals.requestSeq += 1;
        internals.ctx = null;
        setState(internals, initialState());
      },
    },
  };
}

export const membersStore = createMembersStore();
