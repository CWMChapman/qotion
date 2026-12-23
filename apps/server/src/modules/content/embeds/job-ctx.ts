import type { WorkspaceId } from "@tn/core/contracts";
import { systemCtx, type ServiceCtx } from "../../../db/ctx.ts";

/**
 * The only `systemCtx` caller under `modules/content/**`.
 * Built from job payloads for embed sweeps, auto-restores and relation mirroring, never from request input.
 */
export function embedJobCtx(o: {
  workspaceId: WorkspaceId;
  requestId: string;
  now: Date;
  newId: () => string;
}): ServiceCtx {
  return systemCtx(o);
}
