import { CollabConnectQuery, type UserId } from "@tn/core/contracts";
import { AppError } from "../../../../errors.ts";
import { assertUpgradeOrigin } from "../../../../http/security.ts";
import type { CollabDeps } from "./types.ts";

export type UpgradeRequest = {
  query: unknown;
  headers: Record<string, string | string[] | undefined>;
  server: { tnAppOrigin?: string | undefined };
};

/** What the upgrade proves about the caller; becomes the connection context. */
export type UpgradeInfo = { userId: UserId; sessionId: string; userName: string; editorSchemaVersion: number };

function toHeaders(raw: UpgradeRequest["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  return headers;
}

/**
 * The first three steps of the upgrade sequence, in order: parse the query (400), check the Origin
 * (403), resolve the pinned session (401). The rate bucket and the socket cap follow as route hooks.
 */
export async function authenticateUpgrade(deps: Pick<CollabDeps, "auth">, req: UpgradeRequest): Promise<UpgradeInfo> {
  const query = CollabConnectQuery.safeParse(req.query);
  if (!query.success) throw new AppError("VALIDATION_FAILED");
  assertUpgradeOrigin(req);
  const session = await deps.auth.resolveSession(toHeaders(req.headers), query.data.account, query.data.user);
  return {
    userId: session.user.id,
    sessionId: session.sessionId,
    userName: session.user.name,
    editorSchemaVersion: query.data.editorSchemaVersion,
  };
}
