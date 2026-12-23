import {
  OAuthConsentInfo,
  type OAuthConsentRequest,
  OAuthConsentResponse,
  type UserId,
  WorkspacesResponse,
  type WorkspaceSummary,
} from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";

export interface ConsentAccountContext {
  account: number;
  userId: UserId;
}

export interface OAuthConsentApi {
  getConsentInfo(ctx: ConsentAccountContext, oauthQuery: string): Promise<OAuthConsentInfo>;
  submitConsent(ctx: ConsentAccountContext, req: OAuthConsentRequest): Promise<OAuthConsentResponse>;
  listWorkspaces(ctx: ConsentAccountContext): Promise<readonly WorkspaceSummary[]>;
}

export const oauthConsentApi: OAuthConsentApi = {
  getConsentInfo: ({ account, userId }, oauthQuery) => {
    const qs = new URLSearchParams({ oauthQuery }).toString();
    return api().client.get(`/api/v1/oauth/consent-info?${qs}`, OAuthConsentInfo, { account, userId });
  },

  submitConsent: ({ account, userId }, req) =>
    api().client.send("POST", "/api/v1/oauth/consents", req, OAuthConsentResponse, { account, userId }),

  listWorkspaces: async ({ account, userId }) => {
    const res = await api().client.get("/api/v1/workspaces", WorkspacesResponse, { account, userId });
    return res.workspaces;
  },
};
