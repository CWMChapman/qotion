import type { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { can, type Action } from "@tn/core/domain";
import { AppError } from "../../errors.ts";
import { op, type Op, type WorkspaceAccess } from "../workspaces/index.ts";

/** The device's signed-in accounts (`http/request-ctx.ts` `AnySessionCtx` satisfies this structurally). */
export type AnySessionCtxLike = {
  users: ReadonlyArray<{ userId: UserId; sessionId: string }>;
  requestId: string;
  now: Date;
};

// `Op<…>` minus its call signature: just the marker property the coverage test looks for.
type OpMarker = { [K in keyof Op<never, never>]: Op<never, never>[K] };

export type AnySessionOp<I, O> = ((ctx: AnySessionCtxLike, input: I) => Promise<O>) & OpMarker;

/** Where the guarded thing lives: the workspace and the team whose members decide access. */
export type OpTarget<T> = { workspaceId: WorkspaceId; teamId: TeamId; data: T };

export type AnySessionOpSpec<I, T> = {
  access: WorkspaceAccess;
  /** Finds what `input` addresses; null → NOT_FOUND. May throw an AppError (e.g. a bad token) before any user is asked. */
  load(ctx: AnySessionCtxLike, input: I): Promise<OpTarget<T> | null>;
  /** Narrows the device's users (e.g. to the uploader). Default: all of them. */
  eligible?(user: { userId: UserId }, target: OpTarget<T>): boolean;
  /** What to answer when no eligible user may act. Default NOT_FOUND (a read must not reveal existence). */
  denied?: "NOT_FOUND" | "FORBIDDEN";
};

/**
 * A guarded service method for requests that carry no account pin (`device` / `signedUpload` routes).
 * Runs `run` as the first device user who may `action` on the target's team; nobody may → `denied`.
 * Unlike `op` there is no system branch: a system context cannot even be passed in (the type has no
 * `actor`). Tagged with the `OP` marker, taken from a real `op` so this module needs no deep import.
 */
export function opAnySession<I, O, T>(
  action: Action,
  spec: AnySessionOpSpec<I, T>,
  run: (ctx: AnySessionCtxLike, input: I, found: { user: { userId: UserId; sessionId: string }; target: OpTarget<T> }) => Promise<O>,
): AnySessionOp<I, O> {
  const guarded = async (ctx: AnySessionCtxLike, input: I): Promise<O> => {
    // Fail closed on anything that is not a device-session context (e.g. a service ctx, system included).
    if (!Array.isArray(ctx.users)) throw new AppError("FORBIDDEN");
    if (ctx.users.length === 0) throw new AppError("UNAUTHENTICATED");
    const target = await spec.load(ctx, input);
    if (target === null) throw new AppError("NOT_FOUND");
    for (const user of ctx.users) {
      if (spec.eligible !== undefined && !spec.eligible(user, target)) continue;
      const facts = await spec.access.accessFacts({ userId: user.userId, workspaceId: target.workspaceId }, target.teamId);
      if (facts.membership === null || !can({ kind: "user", userId: user.userId }, action, facts)) continue;
      return run(ctx, input, { user, target });
    }
    throw new AppError(spec.denied ?? "NOT_FOUND");
  };
  return Object.assign(guarded, marker(action));
}

function marker(action: Action): OpMarker {
  // Copies the enumerable symbol-keyed `OP` property of a throwaway guarded op.
  const tagged = op(
    action,
    async (ctx) => ({ workspaceId: ctx.workspaceId, membership: null }),
    async () => undefined,
  );
  return Object.assign({}, tagged);
}
