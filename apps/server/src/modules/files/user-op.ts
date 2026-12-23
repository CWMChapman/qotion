import type { AccessFacts, Action } from "@tn/core/domain";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { op, type Op } from "../workspaces/index.ts";

/**
 * `op` for methods only a user (or agent) may call. `op` lets a system context straight through to
 * `run`; file operations have no system path, so it is refused here, before `facts` or `run`.
 */
export function userOp<I, O>(
  action: Action,
  facts: (ctx: ServiceCtx, input: I) => Promise<AccessFacts>,
  run: (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O>,
): Op<I, O> {
  const inner = op(action, facts, run);
  const guarded = async (ctx: ServiceCtx, input: I): Promise<O> => {
    if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
    return inner(ctx, input);
  };
  return Object.assign(guarded, inner);
}
