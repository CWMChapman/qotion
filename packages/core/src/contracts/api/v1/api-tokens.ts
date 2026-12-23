import { z } from "zod";
import { TokenScope } from "../../stored/tenancy.ts";
import { Instant } from "../../stored/date.ts";
import { WorkspaceParams } from "./workspaces.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TOKEN_ID = "tok_01950000000070008000000000d1";
const API_TOKEN_NAME_MAX = 64;
const EXAMPLE_INFO = {
  id: TOKEN_ID,
  name: "CI agent",
  prefix: "tn_pat_AbCdEf",
  scope: "read" as const,
  expiresAt: null,
  lastUsedAt: null,
  createdAt: "2026-12-09T10:00:00.000Z",
};

/** Same values as the stored `TokenScope`; the alias names it for the API-token routes. */
export const ApiTokenScope = TokenScope;
export type ApiTokenScope = z.infer<typeof ApiTokenScope>;

export const ApiTokenInfo = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(API_TOKEN_NAME_MAX),
    prefix: z.string(),
    scope: ApiTokenScope,
    expiresAt: Instant.nullable(),
    lastUsedAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({
    id: "ApiTokenInfo",
    description: "An API token as listed: never the secret, only its 12-character prefix",
    examples: [EXAMPLE_INFO],
  });
export type ApiTokenInfo = z.infer<typeof ApiTokenInfo>;

export const ApiTokenList = z
  .object({ items: z.array(ApiTokenInfo) })
  .meta({
    id: "ApiTokenList",
    description: "The caller's own active API tokens in one workspace",
    examples: [{ items: [EXAMPLE_INFO] }],
  });
export type ApiTokenList = z.infer<typeof ApiTokenList>;

export const CreateApiTokenRequest = z
  .strictObject({
    name: z.string().min(1).max(API_TOKEN_NAME_MAX),
    scope: ApiTokenScope,
    expiresAt: Instant.optional(),
  })
  .meta({
    id: "CreateApiTokenRequest",
    description: "Create an API token bound to this workspace; `expiresAt` must be in the future and within one year",
    examples: [{ name: "CI agent", scope: "read", expiresAt: "2027-06-01T00:00:00.000Z" }],
  });
export type CreateApiTokenRequest = z.infer<typeof CreateApiTokenRequest>;

export const API_TOKEN_PATTERN = /^tn_pat_[A-Za-z0-9_-]{43}$/;

export const CreateApiTokenResponse = z
  .object({ token: z.string().regex(API_TOKEN_PATTERN).nullable(), info: ApiTokenInfo })
  .meta({
    id: "CreateApiTokenResponse",
    description: "The new token, shown once; `token` is null when a retried request replays an earlier create",
    examples: [{ token: `tn_pat_${"A".repeat(43)}`, info: EXAMPLE_INFO }],
  });
export type CreateApiTokenResponse = z.infer<typeof CreateApiTokenResponse>;

export const ApiTokenIdParam = WorkspaceParams.extend({ tokenId: z.string().min(1).max(128) }).meta({
  description: "Path parameters of an API token inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, tokenId: TOKEN_ID }],
});
export type ApiTokenIdParam = z.infer<typeof ApiTokenIdParam>;
