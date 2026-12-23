import { useState, type ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { navigate, workspacePath } from "../../../common/routing/index.ts";
import { ConfirmDialog, toastStore } from "../../../common/ui/index.ts";
import { undoStack } from "../../../common/undo/index.ts";
import { useAccount } from "../../account/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { pageActions } from "../store.ts";

const trashToasts = new Map<PageId, number>();

/** Keeps the "Moved … to Trash" toast of a page, so it can be dropped once the page leaves Trash. */
export function rememberTrashToast(pageId: PageId, toastId: number): void {
  trashToasts.set(pageId, toastId);
}

function dismissTrashToast(pageId: PageId): void {
  const toastId = trashToasts.get(pageId);
  if (toastId === undefined) return;
  trashToasts.delete(pageId);
  toastStore.dismiss(toastId);
}

/** Restores a page and says where it went. */
export async function restoreWithToast(pageId: PageId): Promise<boolean> {
  let message = "Page restored";
  const ok = await pageActions.restore(pageId, undefined, (res) => {
    if (res.restoredTo !== "team-root") return;
    const team = sidebarStore.getState().teams.find((t) => t.id === res.page.teamId);
    message = `Restored to ${team?.name ?? "teamspace"} root — its parent is in Trash`;
  });
  if (!ok) return false;
  undoStack.dropFor(pageId, "restored");
  dismissTrashToast(pageId);
  toastStore.show({ message });
  return ok;
}

export interface DeleteForeverDialogProps {
  pageId: PageId;
  title: string;
  onClose: () => void;
}

/** Confirms a permanent delete, then leaves for Home. */
export function DeleteForeverDialog({ pageId, title, onClose }: DeleteForeverDialogProps): ReactElement {
  const account = useAccount();
  const [busy, setBusy] = useState(false);
  const ws = { n: String(account.accountIndex), slug: account.workspace.slug };
  const label = title === "" ? "Untitled" : title;

  const handleDelete = (): void => {
    if (busy) return;
    setBusy(true);
    void pageActions.deleteForever(pageId).then((ok) => {
      onClose();
      if (!ok) return;
      undoStack.dropFor(pageId, "deleted");
      dismissTrashToast(pageId);
      toastStore.show({ message: "Deleted permanently" });
      navigate(workspacePath(ws));
    });
  };

  return (
    <ConfirmDialog
      title="Delete permanently?"
      description={`“${label}” and any sub-pages will be permanently deleted. This cannot be undone.`}
      confirmLabel="Delete permanently"
      danger
      onCancel={onClose}
      onConfirm={handleDelete}
    />
  );
}
