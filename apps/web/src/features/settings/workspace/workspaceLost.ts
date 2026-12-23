import type { UserId } from "@tn/core/contracts";
import { wipeWorkspace } from "../../../common/offline/wipe.ts";
import { navigate } from "../../../common/routing/index.ts";
import { accountActions } from "../../account/index.ts";

/**
 * After a workspace was deleted or left: drop it from the account, wipe its offline data, and leave the shell.
 * `workspaceLost` flips the open workspace to "not-found" and `navigate` replaces the entry, so Back never
 * reopens the workspace.
 */
export function afterWorkspaceLost(userId: UserId, workspaceId: string): void {
  accountActions.workspaceLost(userId, workspaceId);
  void wipeWorkspace(userId, workspaceId).catch((err: unknown) =>
    console.error("could not wipe a lost workspace", err),
  );
  navigate("/", { replace: true });
}
