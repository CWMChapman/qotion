import {
  type ConsentId,
  McpConnection,
  McpGrantList,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { api, requireOnline } from "../../../common/api/index.ts";

const EmptyResponse = { parse: (): void => undefined };

export interface ConnectionsContext {
  account: number;
  userId: UserId;
}

export interface RevokeConnectionParams extends ConnectionsContext {
  consentId: ConsentId;
}

export interface UpdateConnectionParams extends ConnectionsContext {
  consentId: ConsentId;
  workspaceIds: readonly WorkspaceId[];
}

export interface ConnectionsApi {
  listConnections(ctx: ConnectionsContext): Promise<readonly McpConnection[]>;
  revokeConnection(req: RevokeConnectionParams): Promise<void>;
  /** Replaces the workspaces the connection may use; the consent id and its tokens stay. */
  updateConnection(req: UpdateConnectionParams): Promise<McpConnection>;
}

export const connectionsApi: ConnectionsApi = {
  listConnections: async ({ account, userId }) => {
    const res = await api().client.get("/api/v1/me/mcp-grants", McpGrantList, { account, userId });
    return res.items;
  },

  revokeConnection: async ({ account, userId, consentId }) => {
    await api().gateway.mutate(
      {
        kind: "mcp_grant.revoke",
        method: "DELETE",
        path: `/api/v1/me/mcp-grants/${consentId}`,
        body: {},
        account,
        userId,
      },
      EmptyResponse,
    );
  },

  updateConnection: ({ account, userId, consentId, workspaceIds }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "mcp_grant.update",
          method: "PUT",
          path: `/api/v1/me/mcp-grants/${consentId}`,
          body: { workspaceIds },
          account,
          userId,
        },
        McpConnection,
      ),
    ),
};
