import type { McpToolName, WorkspaceId } from "@tn/core/contracts";
import type { z } from "zod";
import type { ServiceCtx } from "../db/ctx.ts";
import type { Located, McpPrincipal, McpServices } from "./ports.ts";

export type ToolEnv = {
  services: McpServices;
  principal: McpPrincipal;
  /** Step 1 of workspace resolution plus the access checks: locates the id and builds its workspace ctx. */
  resolve(id: string): Promise<{ ctx: ServiceCtx; located: Located }>;
  /** A secondary id; must be in `ctx.workspaceId`. */
  resolveIn(ctx: ServiceCtx, id: string): Promise<Located>;
  /** Steps 2-3 of workspace resolution plus the checks. */
  ctxFor(workspaceId: WorkspaceId | undefined): Promise<ServiceCtx>;
  /** Granted workspaces that the user is still a member of. */
  grantedWorkspaceIds(): Promise<WorkspaceId[]>;
  appUrl: string;
  now: () => Date;
  /** Mints ids for stored members that need one (a view's quick filters). */
  newId: () => string;
  /** "UTC" in v1. */
  zone: string;
};

export type ToolDef<I extends z.ZodType, O extends z.ZodType> = {
  name: McpToolName;
  input: I;
  output: O;
  write: boolean;
  /** Handler of at most 15 lines; helpers live in the same file. */
  run(env: ToolEnv, input: z.infer<I>): Promise<z.infer<O>>;
};

// Named defineToolDef: `@tn/core/contracts` already exports `defineTool` (documentation contracts).
export const defineToolDef = <I extends z.ZodType, O extends z.ZodType>(t: ToolDef<I, O>): ToolDef<I, O> => t;
