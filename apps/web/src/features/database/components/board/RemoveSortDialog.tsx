import { ConfirmDialog } from "../../../../common/ui/index.ts";

export interface RemoveSortDialogProps {
  /** Names of the properties the view is sorted by. */
  names: string[];
  onKeep: () => void;
  onRemove: () => void;
}

/** Asked when a card is reordered by hand in a sorted view. */
export function RemoveSortDialog({ names, onKeep, onRemove }: RemoveSortDialogProps) {
  return (
    <ConfirmDialog
      title="Would you like to remove sorting?"
      description={`This view is sorted by ${names.join(", ") || "a property"}. Manual ordering needs no sort.`}
      confirmLabel="Remove"
      cancelLabel="Don't remove"
      onCancel={onKeep}
      onConfirm={onRemove}
    />
  );
}
