import { useState } from "react";
import type { ReactElement, RefObject } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog, type useAnchor } from "../../../common/ui/index.ts";
import type { SignOutControls, SignOutResult } from "./useSignOut.ts";

/** A log out held back until the user accepts losing unsynced changes; `userId` null means all accounts. */
interface HeldSignOut {
  userId: string | null;
  count: number;
}

interface UnsyncedConfirmInput extends Pick<SignOutControls, "handleSignOut" | "handleSignOutAll"> {
  anchor: ReturnType<typeof useAnchor>;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

function unsyncedText(count: number): string {
  const what = count === 1 ? "1 change hasn't" : `${count} changes haven't`;
  return `${what} synced yet. If you log out now ${count === 1 ? "it" : "they"} will be lost.`;
}

/** The "Unsynced changes" dialog; `hold` opens it when a log out answered `needsConfirm`. */
export function useUnsyncedConfirm({ anchor, triggerRef, handleSignOut, handleSignOutAll }: UnsyncedConfirmInput): {
  dialog: ReactElement | null;
  hold: (userId: string | null, result: SignOutResult) => void;
} {
  const [held, setHeld] = useState<HeldSignOut | null>(null);

  const hold = (userId: string | null, result: SignOutResult): void => {
    if (result === null) return;
    anchor.close();
    setHeld({ userId, count: result.needsConfirm });
  };

  const confirm = ({ userId }: HeldSignOut): void => {
    setHeld(null);
    // Reopen the menu so progress and a failure are visible, as for a direct log out.
    if (triggerRef.current !== null) anchor.openAt(triggerRef.current);
    void (userId === null ? handleSignOutAll({ force: true }) : handleSignOut(userId, { force: true }));
  };

  const cancel = (): void => {
    setHeld(null);
    triggerRef.current?.focus();
  };

  const dialog =
    held === null
      ? null
      : createPortal(
          <ConfirmDialog
            title="Unsynced changes"
            description={unsyncedText(held.count)}
            confirmLabel="Log out anyway"
            danger
            onCancel={cancel}
            onConfirm={() => confirm(held)}
          />,
          document.body,
        );

  return { dialog, hold };
}
