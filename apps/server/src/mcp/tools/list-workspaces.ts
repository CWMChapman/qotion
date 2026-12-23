import { ListWorkspacesInput, ListWorkspacesOutput } from "@tn/core/contracts";
import { defineToolDef } from "../tool.ts";

export const listWorkspacesTool = defineToolDef({
  name: "list_workspaces",
  input: ListWorkspacesInput,
  output: ListWorkspacesOutput,
  write: false,
  async run(env) {
    const ids = await env.grantedWorkspaceIds();
    const workspaces = await Promise.all(
      ids.map(async (id) => {
        const ctx = await env.ctxFor(id);
        const ws = await env.services.workspace(ctx);
        return {
          id: ws.id,
          slug: ws.slug,
          name: ws.name,
          teams: ws.teams.map((t) => ({ id: t.id, name: t.name, kind: t.kind })),
        };
      }),
    );
    return { workspaces };
  },
});
