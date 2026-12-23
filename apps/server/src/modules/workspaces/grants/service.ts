import {
  ConsentId,
  McpConnection,
  McpGrantList,
  OAuthConsentInfo,
  OAuthConsentResponse,
  type OAuthConsentRequest,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { can, type Actor } from "@tn/core/domain";
import type { Db } from "../../../db/client.ts";
import type { ActorCtx } from "../../../db/ctx.ts";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../access.ts";
import { selfOp } from "../op.ts";
import type { OAuthOps } from "./oauth-ops.ts";
import {
  consentEffectiveSince,
  listActiveForUser,
  MAX_GRANT_AGE_MS,
  revokeConsent,
  supersede,
  updateConsent,
  type ActiveGrantRow,
} from "./repo.ts";

export type GrantServiceDeps = {
  db: Pick<Db, "orm" | "pool">;
  oauth: OAuthOps;
  access: Pick<WorkspaceAccess, "accessFacts">;
  now: () => Date;
  newId: () => string;
};

export type SubmitConsentInput = OAuthConsentRequest & { headers?: Headers };

const CLIENT_NAME_MAX = 64;

function extractHost(redirectUri: string): string {
  try {
    const parsed = new URL(redirectUri);
    return parsed.host !== "" ? parsed.host : redirectUri;
  } catch {
    return redirectUri;
  }
}

async function assertGrantAccess(
  access: Pick<WorkspaceAccess, "accessFacts">,
  actor: Extract<Actor, { kind: "user" }>,
  workspaceIds: readonly WorkspaceId[],
): Promise<void> {
  for (const workspaceId of workspaceIds) {
    const facts = await access.accessFacts({ userId: actor.userId, workspaceId });
    if (facts.membership === null || !can(actor, "workspace.manage_grants", facts)) {
      throw new AppError("FORBIDDEN");
    }
  }
}

function groupConnections(rows: readonly ActiveGrantRow[], names: Map<string, string>): McpConnection[] {
  const byConsent = new Map<ConsentId, McpConnection>();
  for (const row of rows) {
    const existing = byConsent.get(row.consentId);
    if (existing !== undefined) {
      existing.workspaces.push({ id: row.workspaceId, name: row.workspaceName });
      continue;
    }
    byConsent.set(row.consentId, {
      consentId: row.consentId,
      clientId: row.clientId,
      clientName: names.get(row.clientId) ?? row.clientId,
      workspaces: [{ id: row.workspaceId, name: row.workspaceName }],
      createdAt: row.createdAt.toISOString(),
    });
  }
  return [...byConsent.values()];
}

async function acceptGrantedConsent(
  deps: GrantServiceDeps,
  opts: { userId: UserId; clientId: string; workspaceIds: readonly WorkspaceId[]; input: SubmitConsentInput },
): Promise<OAuthConsentResponse> {
  const consentId = ConsentId.parse(deps.newId());
  await deps.oauth.revokeTokens(opts.userId, opts.clientId);
  await runInTx(deps.db.pool, (tx) =>
    supersede(tx, {
      userId: opts.userId,
      clientId: opts.clientId,
      consentId,
      workspaceIds: opts.workspaceIds,
      now: deps.now(),
      newId: deps.newId,
    }),
  );
  await deps.oauth.revokeTokens(opts.userId, opts.clientId);
  try {
    const res = await deps.oauth.acceptConsent({
      headers: opts.input.headers ?? new Headers(),
      oauthQuery: opts.input.oauthQuery,
      accept: true,
    });
    return OAuthConsentResponse.parse(res);
  } catch (err) {
    await revokeConsent(deps.db, { userId: opts.userId, consentId, now: deps.now() });
    throw err;
  }
}

async function updateGrantedConsent(
  deps: GrantServiceDeps,
  ctx: ActorCtx & { actor: { kind: "user" } },
  input: { consentId: ConsentId; workspaceIds: readonly WorkspaceId[] },
): Promise<McpConnection> {
  const workspaceIds = [...new Set(input.workspaceIds)];
  const since = await consentEffectiveSince(deps.db, { userId: ctx.actor.userId, consentId: input.consentId });
  if (since === null || deps.now().getTime() - since.getTime() > MAX_GRANT_AGE_MS) throw new AppError("NOT_FOUND");
  await assertGrantAccess(deps.access, ctx.actor, workspaceIds);
  const clientId = await runInTx(deps.db.pool, (tx) =>
    updateConsent(tx, {
      userId: ctx.actor.userId,
      consentId: input.consentId,
      workspaceIds,
      now: deps.now(),
      newId: deps.newId,
    }),
  );
  if (clientId === null) throw new AppError("NOT_FOUND");
  const rows = (await listActiveForUser(deps.db, ctx.actor.userId)).filter((row) => row.consentId === input.consentId);
  const names = await deps.oauth.clientNames([clientId]);
  const connection = groupConnections(rows, names)[0];
  if (connection === undefined) throw new AppError("NOT_FOUND");
  return McpConnection.parse(connection);
}

/** User-only MCP OAuth grant service: consent info, atomic grant creation, listing, revocation and editing. */
export function createGrantService(deps: GrantServiceDeps) {
  const consentInfo = selfOp<string, OAuthConsentInfo>(async (_ctx, oauthQuery) => {
    const query = await deps.oauth.validateQuery(oauthQuery);
    if (query === null) throw new AppError("VALIDATION_FAILED", "Invalid or expired OAuth query");
    return OAuthConsentInfo.parse({
      clientId: query.clientId,
      name: query.clientName.slice(0, CLIENT_NAME_MAX),
      redirectHost: extractHost(query.redirectUri),
    });
  });

  const createConsent = selfOp<SubmitConsentInput, OAuthConsentResponse>(async (ctx, input) => {
    const query = await deps.oauth.validateQuery(input.oauthQuery);
    if (query === null) throw new AppError("VALIDATION_FAILED", "Invalid or expired OAuth query");
    if (!input.accept) {
      const res = await deps.oauth.acceptConsent({
        headers: input.headers ?? new Headers(),
        oauthQuery: input.oauthQuery,
        accept: false,
      });
      return OAuthConsentResponse.parse(res);
    }
    const workspaceIds = [...new Set(input.workspaceIds)];
    await assertGrantAccess(deps.access, ctx.actor, workspaceIds);
    return acceptGrantedConsent(deps, {
      userId: ctx.actor.userId,
      clientId: query.clientId,
      workspaceIds,
      input,
    });
  });

  const list = selfOp<undefined, McpGrantList>(async (ctx) => {
    const rows = await listActiveForUser(deps.db, ctx.actor.userId);
    const clientIds = [...new Set(rows.map((r) => r.clientId))];
    const names = clientIds.length === 0 ? new Map<string, string>() : await deps.oauth.clientNames(clientIds);
    return McpGrantList.parse({ items: groupConnections(rows, names) });
  });

  const revoke = selfOp<ConsentId, void>(async (ctx, consentId) => {
    const clientId = await revokeConsent(deps.db, { userId: ctx.actor.userId, consentId, now: deps.now() });
    if (clientId === null) throw new AppError("NOT_FOUND");
    await deps.oauth.revokeTokens(ctx.actor.userId, clientId);
  });

  const update = selfOp<{ consentId: ConsentId; workspaceIds: readonly WorkspaceId[] }, McpConnection>((ctx, input) =>
    updateGrantedConsent(deps, ctx, input),
  );

  return { consentInfo, createConsent, list, revoke, update };
}

export type GrantService = ReturnType<typeof createGrantService>;
