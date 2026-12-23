import { z } from "zod";
import { ConsentId, WorkspaceId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";

const CLIENT_ID = "dyn_3f9c1a7e5b2d4c60";
const CONSENT_ID = "01950000-0000-7000-8000-0000000000c1";
const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const OAUTH_QUERY_MAX = 4096;
const OAUTH_QUERY = "response_type=code&client_id=dyn_3f9c1a7e5b2d4c60&sig=abc";

const OAuthQueryString = z.string().min(1).max(OAUTH_QUERY_MAX);

export const OAuthConsentInfoQuery = z
  .object({ oauthQuery: OAuthQueryString })
  .meta({
    id: "OAuthConsentInfoQuery",
    description: "Query of the consent-info route: the signed authorize query string the consent page was opened with",
    examples: [{ oauthQuery: OAUTH_QUERY }],
  });
export type OAuthConsentInfoQuery = z.infer<typeof OAuthConsentInfoQuery>;

export const OAuthConsentInfo = z
  .object({ clientId: z.string(), name: z.string().max(64), redirectHost: z.string() })
  .meta({
    id: "OAuthConsentInfo",
    description: "What the consent page shows: the registering client and the host it will be sent back to",
    examples: [{ clientId: CLIENT_ID, name: "Claude", redirectHost: "claude.ai" }],
  });
export type OAuthConsentInfo = z.infer<typeof OAuthConsentInfo>;

export const OAuthConsentRequest = z
  .strictObject({
    workspaceIds: z.array(WorkspaceId).min(1).max(20),
    oauthQuery: OAuthQueryString,
    accept: z.boolean(),
  })
  .meta({
    id: "OAuthConsentRequest",
    description: "Accept or deny a client's request for the chosen workspaces; the client is taken from the signed query",
    examples: [{ workspaceIds: [WORKSPACE_ID], oauthQuery: OAUTH_QUERY, accept: true }],
  });
export type OAuthConsentRequest = z.infer<typeof OAuthConsentRequest>;

export const OAuthConsentResponse = z
  .object({ redirectUri: z.url() })
  .meta({
    id: "OAuthConsentResponse",
    description: "Where the browser goes next: the client's redirect URI carrying the code (or the denial)",
    examples: [{ redirectUri: "https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz" }],
  });
export type OAuthConsentResponse = z.infer<typeof OAuthConsentResponse>;

export const McpConnection = z
  .object({
    consentId: ConsentId,
    clientId: z.string(),
    clientName: z.string(),
    workspaces: z.array(z.object({ id: WorkspaceId, name: z.string() })),
    createdAt: Instant,
  })
  .meta({
    id: "McpConnection",
    description: "One connected MCP client and the workspaces it was granted in a single consent",
    examples: [
      {
        consentId: CONSENT_ID,
        clientId: CLIENT_ID,
        clientName: "Claude",
        workspaces: [{ id: WORKSPACE_ID, name: "Design team" }],
        createdAt: "2026-12-09T10:00:00.000Z",
      },
    ],
  });
export type McpConnection = z.infer<typeof McpConnection>;

export const McpGrantList = z
  .object({ items: z.array(McpConnection) })
  .meta({
    id: "McpGrantList",
    description: "The signed-in user's active MCP connections",
    examples: [{ items: [] }],
  });
export type McpGrantList = z.infer<typeof McpGrantList>;

export const ConsentIdParam = z
  .object({ consentId: ConsentId })
  .meta({ description: "Path parameter: a consent id", examples: [{ consentId: CONSENT_ID }] });
export type ConsentIdParam = z.infer<typeof ConsentIdParam>;

export const UpdateMcpGrantRequest = z
  .strictObject({ workspaceIds: z.array(WorkspaceId).min(1).max(20) })
  .meta({
    id: "UpdateMcpGrantRequest",
    description: "Change the workspaces an existing MCP connection may use; the consent id and tokens stay the same",
    examples: [{ workspaceIds: [WORKSPACE_ID] }],
  });
export type UpdateMcpGrantRequest = z.infer<typeof UpdateMcpGrantRequest>;
