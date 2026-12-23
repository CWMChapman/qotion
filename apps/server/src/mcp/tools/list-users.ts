import { ListUsersInput, ListUsersOutput, WorkspaceId } from "@tn/core/contracts";
import { defineToolDef } from "../tool.ts";

export const listUsersTool = defineToolDef({
  name: "list_users",
  input: ListUsersInput,
  output: ListUsersOutput,
  write: false,
  async run(env, input) {
    const workspaceId = input.workspace_id === undefined ? undefined : WorkspaceId.parse(input.workspace_id);
    const ctx = await env.ctxFor(workspaceId);
    const members = await env.services.memberNames(ctx);
    return {
      users: members.map((m) => ({ id: m.userId, name: m.name })),
    };
  },
});
