import type { View, ViewId } from "@tn/core/contracts";
import { ConfirmDialog } from "../../../../common/ui/index.ts";
import { databaseActions } from "../../store.ts";

export interface DeleteViewDialogProps {
  view: View;
  fallbackViewId: ViewId | undefined;
  onSelectView: (id: ViewId) => void;
  onClose: () => void;
  onDone?: () => void;
}

export function DeleteViewDialog({ view, fallbackViewId, onSelectView, onClose, onDone }: DeleteViewDialogProps) {
  const finish = () => {
    onDone?.();
    onClose();
  };
  return (
    <ConfirmDialog
      title="Delete view?"
      description={`“${view.config.name}” will be permanently deleted.`}
      confirmLabel="Delete view"
      danger
      onCancel={finish}
      onConfirm={() => {
        finish();
        databaseActions.deleteView(view.config.id);
        if (fallbackViewId !== undefined) onSelectView(fallbackViewId);
      }}
    />
  );
}
