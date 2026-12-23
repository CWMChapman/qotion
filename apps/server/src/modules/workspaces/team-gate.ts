import type { TeamId } from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import type { WorkspaceAccess } from "./access.ts";

export type TeamGate = {
  teamFacts(ctx: ServiceCtx, input: { teamId: TeamId }): Promise<AccessFacts>;
  workspaceFacts(ctx: ServiceCtx): Promise<AccessFacts>;
};

/**
 * Shared `:teamId` facts helper for `op()`.
 * Non-members are returned unchanged so `op` answers 404; workspace members who cannot `team.read`
 * (private team non-member or unknown team) get `NOT_FOUND` instead of 403 to avoid leaking existence.
 */
export function createTeamGate(access: Pick<WorkspaceAccess, "accessFacts">): TeamGate {
  return {
    async teamFacts(ctx, { teamId }) {
      if (ctx.actor.kind === "system") {
        throw new Error("teamFacts: system actor is unsupported");
      }
      const facts = await access.accessFacts(subjectOf(ctx), teamId);
      if (facts.membership !== null && !can(ctx.actor, "team.read", facts)) {
        throw new AppError("NOT_FOUND");
      }
      return facts;
    },
    workspaceFacts(ctx) {
      return access.accessFacts(subjectOf(ctx));
    },
  };
}
