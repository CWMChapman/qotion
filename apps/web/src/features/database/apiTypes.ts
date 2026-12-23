// Call types shared by api.ts and the per-area api files it spreads in (templatesApi.ts).
import type { UserId, WorkspaceId } from "@tn/core/contracts";
import type { ApiClient, Gateway } from "../../common/api/index.ts";

/** Who a call acts as: the account index is resolved by the caller from the user, never guessed here. */
export interface ApiScope {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

/** Scope plus the mutation id the store minted for this write; it is the only place the id lives. */
export interface WriteCall extends ApiScope {
  clientMutationId: string;
}
export type ApiHandle = { client: Pick<ApiClient, "get">; gateway: Gateway };
