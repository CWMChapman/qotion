import {
  ApiTokenList,
  type ApiTokenInfo,
  type CreateApiTokenRequest,
  type CreateApiTokenResponse,
  CreateApiTokenResponse as CreateApiTokenResponseSchema,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { api, requireOnline } from "../../../common/api/index.ts";

const EmptyResponse = { parse: (): void => undefined };

export interface ApiTokensContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface CreateApiTokenParams extends ApiTokensContext {
  input: CreateApiTokenRequest;
}

export interface RevokeApiTokenParams extends ApiTokensContext {
  tokenId: string;
}

export interface ApiTokensApi {
  listApiTokens(ctx: ApiTokensContext): Promise<readonly ApiTokenInfo[]>;
  createApiToken(req: CreateApiTokenParams): Promise<CreateApiTokenResponse>;
  revokeApiToken(req: RevokeApiTokenParams): Promise<void>;
}

function tokensPath(workspaceId: WorkspaceId): string {
  return `/api/v1/workspaces/${workspaceId}/api-tokens`;
}

export const apiTokensApi: ApiTokensApi = {
  listApiTokens: async ({ account, userId, workspaceId }) => {
    const res = await api().client.get(tokensPath(workspaceId), ApiTokenList, { account, userId });
    return res.items;
  },

  createApiToken: ({ account, userId, workspaceId, input }) =>
    requireOnline(
      api().gateway.mutate(
        {
          kind: "api_token.create",
          method: "POST",
          path: tokensPath(workspaceId),
          body: input,
          account,
          userId,
          workspaceId,
        },
        CreateApiTokenResponseSchema,
      ),
    ),

  revokeApiToken: async ({ account, userId, workspaceId, tokenId }) => {
    await requireOnline(
      api().gateway.mutate(
        {
          kind: "api_token.revoke",
          method: "DELETE",
          path: `${tokensPath(workspaceId)}/${tokenId}`,
          body: {},
          account,
          userId,
          workspaceId,
        },
        EmptyResponse,
      ),
    );
  },
};
