import type { ReactElement } from "react";
import { ConfirmDialog } from "../../../common/ui/index.ts";

interface DeleteForeverDialogProps {
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirmation before a permanent delete; the server removes the page's whole subtree in one call. */
export function DeleteForeverDialog({ title, onCancel, onConfirm }: DeleteForeverDialogProps): ReactElement {
  return (
    <ConfirmDialog
      title="Delete forever?"
      description={`“${title}” and every page inside it will be permanently deleted. This cannot be undone.`}
      confirmLabel="Delete forever"
      danger
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
