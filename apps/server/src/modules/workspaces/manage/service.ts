import {
  TeamId,
  WorkspaceDeletedDiffV1,
  parseActivityDiff,
  type CreateWorkspaceRequest,
  type CreateWorkspaceResponse,
  type DeleteWorkspaceRequest,
  type UpdateWorkspaceRequest,
  type UpdateWorkspaceResponse,
  type UserId,
  type WorkspaceId,
  type WorkspaceRole,
  type WorkspaceSummary,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { noticeWorkspaceUpdated } from "../../../infra/bus/notices.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { WorkspaceHooks } from "../hooks.ts";
import { op, selfOp } from "../op.ts";
import { ensurePersonalTeamInTx } from "../personal-team.ts";
import {
  findById,
  insertMember,
  insertTeam,
  insertTeamMember,
  insertWorkspace,
  isUniqueViolation,
  type Conn,
  type WorkspaceRow,
} from "../repo.ts";
import { revokeAllForWorkspace as revokeAllTokensForWorkspace } from "../api-tokens/repo.ts";
import { revokeAllForWorkspace as revokeAllGrantsForWorkspace } from "../grants/repo.ts";
import { deriveWorkspaceId } from "./derive-id.ts";
import {
  deleteAllMembers,
  findSlugsWithPrefix,
  markDeleted,
  revokeAllPendingInvitations,
  updateWorkspaceRow,
} from "./repo.ts";
import { nextFreeSlug, slugify } from "./slug.ts";

export interface ManageServiceDeps {
  orm: Conn["orm"];
  write: WriteDeps;
  newId: () => string;
  access: Pick<WorkspaceAccess, "accessFacts">;
  hooks: Pick<WorkspaceHooks, "emitAccessChanged">;
}

const SLUG_UNIQUE = "workspaces_slug_unique";
const SLUG_ATTEMPTS = 3;

function toSummary(row: WorkspaceRow, role: WorkspaceRole): WorkspaceSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    icon: row.icon,
    kind: row.kind,
    role,
  };
}

interface CreateTxInput {
  tx: WriteTx;
  s: Scoped;
  ctx: ServiceCtx;
  userId: UserId;
  input: CreateWorkspaceRequest;
  newId: () => string;
}

async function createSharedWorkspaceTx(p: CreateTxInput): Promise<{ summary: WorkspaceSummary; changed: ("name" | "icon")[] }> {
  const { tx, s, ctx, userId, input, newId } = p;
  const base = slugify(input.name);
  const taken = new Set(await findSlugsWithPrefix(tx, base));
  const slug = nextFreeSlug(base, taken);
  const at = ctx.now;
  await insertWorkspace(tx, { id: s.workspaceId, slug, name: input.name, kind: "shared", createdBy: userId, at });
  if (input.icon !== undefined) {
    await updateWorkspaceRow(tx, s.workspaceId, { icon: input.icon, at });
  }
  await insertMember(s, { userId, role: "owner", at });
  const teamId = TeamId.parse(newId());
  await insertTeam(s, {
    id: teamId,
    name: "General",
    visibility: "open",
    isDefault: true,
    position: keyBetween(null, null),
    createdBy: userId,
    at,
  });
  await insertTeamMember(s, { teamId, userId, role: "owner", at });
  await ensurePersonalTeamInTx(s, { userId, at, newId });
  const changed: ("name" | "icon")[] = input.icon === undefined ? ["name"] : ["name", "icon"];
  const summary: WorkspaceSummary = {
    id: s.workspaceId,
    slug,
    name: input.name,
    icon: input.icon ?? null,
    kind: "shared",
    role: "owner",
  };
  return { summary, changed };
}

interface CreateRetryInput {
  deps: ManageServiceDeps;
  ctx: ServiceCtx;
  userId: UserId;
  input: CreateWorkspaceRequest;
}

async function createWithSlugRetry(p: CreateRetryInput): Promise<CreateWorkspaceResponse> {
  const { deps, ctx, userId, input } = p;
  const workspaceId: WorkspaceId = ctx.workspaceId;
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt += 1) {
    try {
      return await withWrite(deps.write, ctx, {
        intent: { verb: "workspace.created", targetType: "workspace", targetId: workspaceId },
        run: async (tx, s) => {
          const { summary, changed } = await createSharedWorkspaceTx({ tx, s, ctx, userId, input, newId: deps.newId });
          return {
            result: { workspace: summary },
            activity: {
              verb: "workspace.created",
              targetType: "workspace",
              targetId: workspaceId,
              diff: parseActivityDiff("workspace.created", { v: 1, changed }),
            },
          };
        },
        replay: async (tx, s) => {
          const row = await findById(tx, s.workspaceId);
          if (row === null) throw new AppError("NOT_FOUND");
          return { workspace: toSummary(row, "owner") };
        },
      });
    } catch (err) {
      if (!isUniqueViolation(err, SLUG_UNIQUE)) throw err;
    }
  }
  throw new AppError("CONFLICT", "could not allocate a workspace slug");
}

/**
 * Shared-workspace management service (`create` + `update` + `remove`).
 */
async function removeTx(s: Scoped, ctx: ServiceCtx) {
  const marked = await markDeleted(s.tx, s.workspaceId, {
    at: ctx.now,
    by: ctx.actor.kind === "system" ? null : ctx.actor.userId,
  });
  if (marked === null) throw new AppError("NOT_FOUND");
  // Revoking waits for an in-flight accept's row lock; deleting members cuts every access read.
  await revokeAllPendingInvitations(s.tx, s.workspaceId, ctx.now);
  const memberIds = await deleteAllMembers(s);
  await revokeAllGrantsForWorkspace(s.tx, s.workspaceId, ctx.now);
  await revokeAllTokensForWorkspace(s.tx, s.workspaceId, ctx.now);
  const diff = WorkspaceDeletedDiffV1.parse({ v: 1, memberCount: memberIds.length });
  return {
    result: memberIds,
    activity: { verb: "workspace.deleted", targetType: "workspace", targetId: s.workspaceId, diff },
  };
}

function makeRemoveOp(deps: ManageServiceDeps) {
  const workspaceFacts = (ctx: ServiceCtx) => deps.access.accessFacts(subjectOf(ctx));
  return op<DeleteWorkspaceRequest, void>(
    "workspace.delete",
    workspaceFacts,
    async (ctx, input) => {
      const row = await findById({ orm: deps.orm }, ctx.workspaceId);
      if (row === null) throw new AppError("NOT_FOUND");
      if (row.kind === "personal") throw new AppError("FORBIDDEN", "cannot delete a personal workspace");
      if (input.confirmName.trim() !== row.name.trim()) {
        throw new AppError("VALIDATION_FAILED", "the typed name does not match the workspace name");
      }
      const memberIds = await withWrite(deps.write, ctx, {
        intent: { verb: "workspace.deleted", targetType: "workspace", targetId: ctx.workspaceId },
        run: async (_tx, s) => removeTx(s, ctx),
        replay: async () => {
          // A retry cannot reach this: membership is gone, so `op` answers NOT_FOUND first.
          throw new AppError("NOT_FOUND");
        },
      });
      for (const userId of memberIds) await deps.hooks.emitAccessChanged(userId, ctx.workspaceId);
    },
  );
}

export function createManageService(deps: ManageServiceDeps) {
  const workspaceFacts = (ctx: ServiceCtx) => deps.access.accessFacts(subjectOf(ctx));

  const create = selfOp<CreateWorkspaceRequest, CreateWorkspaceResponse>(async (actorCtx, input) => {
    const workspaceId = deriveWorkspaceId(actorCtx.actor.userId, actorCtx.clientMutationId);
    const ctx: ServiceCtx = { ...actorCtx, workspaceId };
    return createWithSlugRetry({ deps, ctx, userId: actorCtx.actor.userId, input });
  });

  const update = op<UpdateWorkspaceRequest, UpdateWorkspaceResponse>(
    "workspace.update",
    workspaceFacts,
    async (ctx, input, f) => {
      if (f.membership === null) throw new AppError("FORBIDDEN");
      const role = f.membership.role;
      const changed: ("name" | "icon")[] = [];
      if (input.name !== undefined) changed.push("name");
      if (input.icon !== undefined) changed.push("icon");
      const diff = parseActivityDiff("workspace.updated", { v: 1, changed });

      const response = await withWrite(deps.write, ctx, {
        intent: { verb: "workspace.updated", targetType: "workspace", targetId: ctx.workspaceId },
        run: async (tx) => {
          const updated = await updateWorkspaceRow(tx, ctx.workspaceId, {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.icon === undefined ? {} : { icon: input.icon }),
            at: ctx.now,
          });
          if (updated === null) throw new AppError("NOT_FOUND");
          return {
            result: { workspace: toSummary(updated, role) },
            activity: {
              verb: "workspace.updated",
              targetType: "workspace",
              targetId: ctx.workspaceId,
              diff,
            },
          };
        },
        replay: async (tx, s) => {
          const row = await findById(tx, s.workspaceId);
          if (row === null) throw new AppError("NOT_FOUND");
          return { workspace: toSummary(row, role) };
        },
      });
      // Other members and tabs show the name and icon too.
      deps.write.bus.publish(noticeWorkspaceUpdated(ctx.workspaceId));
      return response;
    },
  );

  const remove = makeRemoveOp(deps);

  return { create, update, remove };
}

export type ManageService = ReturnType<typeof createManageService>;
