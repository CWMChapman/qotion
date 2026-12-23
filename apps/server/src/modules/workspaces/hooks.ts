import type { PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { Scoped } from "../../db/scoped.ts";
import type { AuthUser } from "../../infra/auth/port.ts";

export type AccessChangedHandler = (e: { userId: UserId; workspaceId: WorkspaceId }) => Promise<void>;

export type TeamDeletingEvent = {
  /** The open team-delete transaction; handlers write through it. */
  s: Scoped;
  teamId: TeamId;
  /** Where the pages go (for `trash`, the actor's personal team). */
  targetTeamId: TeamId;
  trash: boolean;
  actorUserId: UserId;
  at: Date;
};

/** Runs inside the team-delete tx; returns the page ids whose audience changed. A throw rolls the delete back. */
export type TeamDeletingHandler = (e: TeamDeletingEvent) => Promise<PageId[]>;

/** Runs after the team-delete tx committed; a failure is reported, never surfaced. */
export type TeamDeletedHandler = (pageIds: readonly PageId[]) => Promise<void>;

export type WorkspaceHooksDeps = {
  /** Creates the user's personal workspace when missing (idempotent); see `ensurePersonalWorkspace`. */
  ensurePersonalWorkspace: (user: AuthUser) => Promise<unknown>;
  /** A handler failed after the write committed; report it, never fail the request over it. */
  reportError: (err: unknown) => void;
};

export type WorkspaceHooks = {
  /** Register with `auth.onUserCreated` in `app.ts`: the new user gets a personal workspace. */
  onUserCreated(user: AuthUser): Promise<void>;
  /** Later modules (the `/ws` hub) subscribe to membership changes here. */
  onAccessChanged(fn: AccessChangedHandler): void;
  /** Called by services only after the committing write has resolved. Handlers run in registration order. */
  emitAccessChanged(userId: UserId, workspaceId: WorkspaceId): Promise<void>;
  /** Later modules (content, notifications) subscribe to team deletion here. */
  onTeamDeleting(fn: TeamDeletingHandler): void;
  /** Runs the registered handlers in order inside the delete tx; errors propagate and roll it back. */
  runTeamDeleting(e: TeamDeletingEvent): Promise<PageId[]>;
  /** After-commit reactions (collab recheck, socket refetch). */
  onTeamDeleted(fn: TeamDeletedHandler): void;
  emitTeamDeleted(pageIds: readonly PageId[]): Promise<void>;
};

export function createWorkspaceHooks(deps: WorkspaceHooksDeps): WorkspaceHooks {
  const handlers: AccessChangedHandler[] = [];
  const deleting: TeamDeletingHandler[] = [];
  const deleted: TeamDeletedHandler[] = [];
  return {
    async onUserCreated(user) {
      await deps.ensurePersonalWorkspace(user);
    },
    onAccessChanged(fn) {
      handlers.push(fn);
    },
    async emitAccessChanged(userId, workspaceId) {
      for (const handler of handlers) {
        try {
          await handler({ userId, workspaceId });
        } catch (err) {
          deps.reportError(err);
        }
      }
    },
    onTeamDeleting(fn) {
      deleting.push(fn);
    },
    async runTeamDeleting(e) {
      const pageIds: PageId[] = [];
      for (const handler of deleting) pageIds.push(...(await handler(e)));
      return pageIds;
    },
    onTeamDeleted(fn) {
      deleted.push(fn);
    },
    async emitTeamDeleted(pageIds) {
      if (pageIds.length === 0) return;
      for (const handler of deleted) {
        try {
          await handler(pageIds);
        } catch (err) {
          deps.reportError(err);
        }
      }
    },
  };
}
