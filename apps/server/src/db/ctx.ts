import type { UserId, WorkspaceId } from "@tn/core/contracts";
import type { Actor } from "@tn/core/domain";

/** Server-only; never produced by `http/ctx`. Built by `systemCtx` for jobs, seeding and sweeps. */
export type SystemActor = { kind: "system" };
export type CtxActor = Actor | SystemActor;

// Only `systemCtx` adds to this set, so `{ kind: "system" }` built from data (JSON, a job payload, a
// literal) is not a system actor: `isSystemActor` is the one check that grants the authorization bypass.
const minted = new WeakSet<object>();

export function isSystemActor(actor: CtxActor): actor is SystemActor {
  return actor.kind === "system" && minted.has(actor);
}

/** Fails closed on a system-shaped actor that `systemCtx` did not mint. */
export function assertMintedSystemActor(actor: SystemActor): void {
  if (!isSystemActor(actor)) throw new Error("forged system actor: build it with systemCtx");
}

export type ActorCtx = {
  actor: CtxActor;
  accountIndex: number | null;
  sessionId: string | null;
  requestId: string;
  clientMutationId: string;
  now: Date;
};

export type ServiceCtx = ActorCtx & { workspaceId: WorkspaceId };

/** What a user `ServiceCtx` maps to for access reads. */
export type AccessSubject = { userId: UserId; workspaceId: WorkspaceId };

/** `userId` for user/agent actors, `"system"` for the system actor (the `activity.actor_id` value). */
export function actorId(actor: CtxActor): string {
  if (actor.kind !== "system") return actor.userId;
  assertMintedSystemActor(actor);
  return "system";
}

export function subjectOf(ctx: ServiceCtx): AccessSubject {
  if (ctx.actor.kind === "system") throw new Error("subjectOf: the system actor has no user subject");
  return { userId: ctx.actor.userId, workspaceId: ctx.workspaceId };
}

export function systemCtx(o: {
  workspaceId: WorkspaceId;
  requestId: string;
  now: Date;
  newId: () => string;
  clientMutationId?: string;
}): ServiceCtx {
  const actor: SystemActor = Object.freeze({ kind: "system" });
  minted.add(actor);
  return {
    actor,
    accountIndex: null,
    sessionId: null,
    requestId: o.requestId,
    clientMutationId: o.clientMutationId ?? o.newId(),
    now: o.now,
    workspaceId: o.workspaceId,
  };
}
