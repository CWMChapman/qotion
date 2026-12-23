import type { UserId } from "@tn/core/contracts";

/** OAuth operations implemented by `infra/auth/oauth.ts` (`Auth.oauth`) and consumed by `workspaces/grants`. */
export interface OAuthOps {
  validateQuery(oauthQuery: string): Promise<{ clientId: string; clientName: string; redirectUri: string } | null>;
  acceptConsent(input: { headers: Headers; oauthQuery: string; accept: boolean }): Promise<{ redirectUri: string }>;
  revokeTokens(userId: UserId, clientId: string): Promise<void>;
  clientNames(clientIds: string[]): Promise<Map<string, string>>;
}
