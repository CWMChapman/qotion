import { can, type AccessFacts, type Action } from "@tn/core/domain";
import { assertMintedSystemActor, type ActorCtx, type ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";

export const OP: unique symbol = Symbol("tn.op");

export type Op<I, O> = ((ctx: ServiceCtx, input: I) => Promise<O>) & { readonly [OP]: Action | "self" };
export type SelfOp<I, O> = ((ctx: ActorCtx, input: I) => Promise<O>) & { readonly [OP]: "self" };

/**
 * A guarded service method. user/agent: `facts` → no membership → NOT_FOUND; `can` false → FORBIDDEN.
 * System actor: `facts` is NOT called (facts fns may use `subjectOf`, which throws for system) and
 * `run` gets `{ workspaceId, membership: null }` without any `can()`. Facts read `ctx.workspaceId`
 * only, never a workspace id from the input.
 */
export function op<I, O>(
  action: Action,
  facts: (ctx: ServiceCtx, input: I) => Promise<AccessFacts>,
  run: (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O>,
): Op<I, O> {
  const guarded = async (ctx: ServiceCtx, input: I): Promise<O> => {
    const actor = ctx.actor;
    if (actor.kind === "system") {
      assertMintedSystemActor(actor);
      return run(ctx, input, { workspaceId: ctx.workspaceId, membership: null });
    }
    const f = await facts(ctx, input);
    // The tenancy gate: facts resolved through an input id in another workspace never authorize this one.
    if (f.workspaceId !== ctx.workspaceId || f.membership === null) throw new AppError("NOT_FOUND");
    if (!can(actor, action, f)) throw new AppError("FORBIDDEN");
    return run(ctx, input, f);
  };
  return Object.assign(guarded, { [OP]: action });
}

/** User-only self data (own prefs, own workspace list); agent and system actors → FORBIDDEN. */
export function selfOp<I, O>(
  run: (ctx: ActorCtx & { actor: { kind: "user" } }, input: I) => Promise<O>,
): SelfOp<I, O> {
  const guarded = async (ctx: ActorCtx, input: I): Promise<O> => {
    const actor = ctx.actor;
    if (actor.kind !== "user") throw new AppError("FORBIDDEN");
    return run({ ...ctx, actor }, input);
  };
  return Object.assign(guarded, { [OP]: "self" as const });
}

export function isOp(fn: unknown): boolean {
  return typeof fn === "function" && OP in fn;
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function unguardedMembers(value: unknown, path: string): string[] {
  if (isOp(value)) return [];
  if (typeof value === "function") return [path];
  if (typeof value !== "object" || value === null || !isPlainObject(value)) return [path];
  return Object.entries(value).flatMap(([name, member]) => unguardedMembers(member, `${path}.${name}`));
}

/**
 * Coverage guard: every member of a service must be an `op` or `selfOp`, nested plain objects
 * included (reported as `sub.method`). A class instance or any other non-op value is unguarded too.
 */
export function assertEveryMethodIsOp(service: Record<string, unknown>): void {
  const unguarded = Object.entries(service).flatMap(([name, member]) => unguardedMembers(member, name));
  if (unguarded.length > 0) throw new Error(`unguarded: ${unguarded.join(", ")}`);
}
