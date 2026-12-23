// What the peek header's buttons and menu do to the row, and which rows are its neighbours.
import type { RowId } from "@tn/core/contracts";
import { copyLinkWithToast } from "../../common/clipboard/copyText.ts";
import { toastStore } from "../../common/ui/index.ts";
import { databaseActions, getNavList, useDatabase } from "../database/index.ts";
import type { PeekAction } from "./PeekBar.tsx";

export function peekNeighbours(rowId: RowId): { previous: RowId | undefined; next: RowId | undefined } {
  const order = getNavList();
  const index = order.indexOf(rowId);
  return {
    previous: index > 0 ? order[index - 1] : undefined,
    next: index >= 0 && index < order.length - 1 ? order[index + 1] : undefined,
  };
}

export interface PeekActionTarget {
  rowId: RowId;
  inactive: boolean;
  fullPath: string;
  expand: () => void;
  onStep: (rowId: RowId) => void;
  onClose: () => void;
}

export function usePeekActions({ rowId, inactive, fullPath, expand, onStep, onClose }: PeekActionTarget): PeekAction[] {
  const from = useDatabase((s) => s.rows[rowId]?.collectionId);
  const { previous, next } = peekNeighbours(rowId);

  const duplicate = (): void => {
    void databaseActions.duplicateRow(rowId).then((copyId) => {
      if (copyId !== null) onStep(copyId);
    });
  };

  const copyLink = (): void => {
    const url = typeof window === "undefined" ? fullPath : `${window.location.origin}${fullPath}`;
    void copyLinkWithToast(url);
  };

  const trash = (): void => {
    databaseActions.trashRow(rowId);
    onClose();
    if (from !== undefined) {
      toastStore.show({
        message: "Moved to Trash",
        action: {
          label: "Undo",
          onAction: () => databaseActions.restoreRow(rowId, from).then(() => undefined),
        },
      });
    }
  };

  return [
    { id: "expand", disabled: inactive, run: expand },
    { id: "previous", disabled: inactive || previous === undefined, run: () => previous !== undefined && onStep(previous) },
    { id: "next", disabled: inactive || next === undefined, run: () => next !== undefined && onStep(next) },
    { id: "duplicate", disabled: inactive, run: duplicate },
    { id: "link", disabled: inactive, run: copyLink },
    { id: "trash", disabled: inactive, run: trash },
  ];
}
