import type { WorkspaceId } from "@tn/core/contracts";
import type { ServiceCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";
import type { Located, McpAuthPort, McpPrincipal, McpServices } from "./ports.ts";
import type { ToolEnv } from "./tool.ts";

export interface CreateToolEnvOptions {
  port: McpAuthPort;
  services: McpServices;
  principal: McpPrincipal;
  appUrl: string;
  now: () => Date;
  newId: () => string;
  requestId: string;
}

/** Enforces that read-scoped principals cannot invoke write tools. */
export function assertToolScope(principal: McpPrincipal, write: boolean): void {
  if (write && principal.scope !== "read_write") {
    throw new AppError("FORBIDDEN");
  }
}

async function authorizeWorkspace(
  port: McpAuthPort,
  principal: McpPrincipal,
  workspaceId: WorkspaceId,
): Promise<void> {
  // Membership checked first so non-members receive NOT_FOUND without leaking cross-tenant existence.
  const memberSince = await port.memberSince(principal.userId, workspaceId);
  if (memberSince === null) throw new AppError("NOT_FOUND");
  if (principal.kind === "pat") {
    // A token minted before the user's current membership (removed, then re-added) stays dead.
    if (principal.workspaceId !== workspaceId || principal.createdAt.getTime() < memberSince.getTime()) {
      throw new AppError("FORBIDDEN");
    }
    return;
  }
  const grants = await port.grantedWorkspaces({
    consentId: principal.consentId,
    userId: principal.userId,
    clientId: principal.clientId,
  });
  const grant = grants.find((g) => g.workspaceId === workspaceId);
  if (grant === undefined || grant.createdAt.getTime() < memberSince.getTime()) {
    throw new AppError("FORBIDDEN");
  }
}

function buildServiceCtx(opts: CreateToolEnvOptions, workspaceId: WorkspaceId): ServiceCtx {
  return {
    actor: {
      kind: "agent",
      userId: opts.principal.userId,
      clientId: opts.principal.clientId,
      scope: opts.principal.scope,
    },
    accountIndex: null,
    sessionId: null,
    workspaceId,
    requestId: opts.requestId,
    clientMutationId: opts.newId(),
    now: opts.now(),
  };
}

async function listGrantedWorkspaceIds(port: McpAuthPort, principal: McpPrincipal): Promise<WorkspaceId[]> {
  if (principal.kind === "pat") {
    const memberSince = await port.memberSince(principal.userId, principal.workspaceId);
    const current = memberSince !== null && principal.createdAt.getTime() >= memberSince.getTime();
    return current ? [principal.workspaceId] : [];
  }
  const grants = await port.grantedWorkspaces({
    consentId: principal.consentId,
    userId: principal.userId,
    clientId: principal.clientId,
  });
  const active: WorkspaceId[] = [];
  for (const grant of grants) {
    const memberSince = await port.memberSince(principal.userId, grant.workspaceId);
    if (memberSince !== null && grant.createdAt.getTime() >= memberSince.getTime()) {
      active.push(grant.workspaceId);
    }
  }
  return active;
}

async function resolveScoped(
  opts: { port: McpAuthPort; principal: McpPrincipal },
  ctx: ServiceCtx,
  id: string,
): Promise<Located> {
  const located = await opts.port.locate(id);
  if (located === null) throw new AppError("NOT_FOUND");
  if (located.workspaceId !== ctx.workspaceId) {
    const memberSince = await opts.port.memberSince(opts.principal.userId, located.workspaceId);
    if (memberSince === null) throw new AppError("NOT_FOUND");
    throw new AppError("FORBIDDEN");
  }
  return located;
}

/**
 * Builds the per-request `ToolEnv` implementing workspace resolution and access checks.
 */
export function createToolEnv(opts: CreateToolEnvOptions): ToolEnv {
  const { port, services, principal, appUrl, now } = opts;

  async function ctxFor(workspaceId: WorkspaceId | undefined): Promise<ServiceCtx> {
    if (workspaceId !== undefined) {
      await authorizeWorkspace(port, principal, workspaceId);
      return buildServiceCtx(opts, workspaceId);
    }
    const ids = await listGrantedWorkspaceIds(port, principal);
    const only = ids[0];
    if (only === undefined) throw new AppError("FORBIDDEN");
    if (ids.length > 1) {
      throw new AppError("WORKSPACE_REQUIRED", `Multiple workspaces granted; specify workspace_id: ${ids.join(", ")}`);
    }
    return buildServiceCtx(opts, only);
  }

  async function resolve(id: string): Promise<{ ctx: ServiceCtx; located: Located }> {
    const located = await port.locate(id);
    if (located === null) throw new AppError("NOT_FOUND");
    const ctx = await ctxFor(located.workspaceId);
    return { ctx, located };
  }

  return {
    services,
    principal,
    resolve,
    resolveIn: (ctx, id) => resolveScoped({ port, principal }, ctx, id),
    ctxFor,
    grantedWorkspaceIds: () => listGrantedWorkspaceIds(port, principal),
    appUrl,
    now,
    newId: opts.newId,
    zone: "UTC",
  };
}
