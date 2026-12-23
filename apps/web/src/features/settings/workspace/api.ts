import {
  UpdateWorkspaceResponse,
  WorkspaceDetail,
  type DeleteWorkspaceRequest,
  type UpdateWorkspaceRequest,
  type UserId,
  type WorkspaceId,
  type WorkspaceSummary,
} from "@tn/core/contracts";
import { ApiError, api, type ResponseSchema } from "../../../common/api/index.ts";

export interface WorkspaceContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

const EmptyResponse: ResponseSchema<void> = { parse: (): void => undefined };

export interface WorkspaceApi {
  getWorkspace(ctx: WorkspaceContext): Promise<WorkspaceSummary>;
  updateWorkspace(ctx: WorkspaceContext, input: UpdateWorkspaceRequest): Promise<WorkspaceSummary>;
  /** Deletes the workspace for everyone; a 404 (already gone, e.g. a retry) counts as done. */
  deleteWorkspace(ctx: WorkspaceContext, input: DeleteWorkspaceRequest): Promise<void>;
  /** Removes the signed-in user from the workspace. */
  leaveWorkspace(ctx: WorkspaceContext): Promise<void>;
}

export const workspaceApi: WorkspaceApi = {
  async getWorkspace(ctx) {
    const res = await api().client.get(`/api/v1/workspaces/${ctx.workspaceId}`, WorkspaceDetail, {
      account: ctx.account,
      userId: ctx.userId,
    });
    return res.workspace;
  },
  async updateWorkspace(ctx, input) {
    const res = await api().client.send("PATCH", `/api/v1/workspaces/${ctx.workspaceId}`, input, UpdateWorkspaceResponse, {
      account: ctx.account,
      userId: ctx.userId,
    });
    return res.workspace;
  },
  async deleteWorkspace(ctx, input) {
    try {
      await api().gateway.mutate(
        {
          kind: "workspace.delete",
          method: "DELETE",
          path: `/api/v1/workspaces/${ctx.workspaceId}`,
          body: input,
          account: ctx.account,
          userId: ctx.userId,
          workspaceId: ctx.workspaceId,
        },
        EmptyResponse,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return;
      throw err;
    }
  },
  async leaveWorkspace(ctx) {
    await api().gateway.mutate(
      {
        kind: "member.remove",
        method: "DELETE",
        path: `/api/v1/workspaces/${ctx.workspaceId}/members/${ctx.userId}`,
        body: {},
        account: ctx.account,
        userId: ctx.userId,
        workspaceId: ctx.workspaceId,
      },
      EmptyResponse,
    );
  },
};
