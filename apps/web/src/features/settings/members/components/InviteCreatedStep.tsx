import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { CreateInvitationResponse } from "@tn/core/contracts";
import { copyText } from "../../../../common/clipboard/copyText.ts";

interface InviteCreatedStepProps {
  titleId: string;
  result: CreateInvitationResponse;
  hadEmail: boolean;
  onClose: () => void;
}

/** Second step of the invite dialog: the new link, with Copy focused. */
export function InviteCreatedStep({ titleId, result, hadEmail, onClose }: InviteCreatedStepProps): ReactElement {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copyRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    copyRef.current?.focus();
  }, []);

  const handleCopy = async (): Promise<void> => {
    setCopied(await copyText(result.link));
  };

  return (
    <div className="invite-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <h2 id={titleId} className="invite-dialog__title">
        Invitation created
      </h2>
      {hadEmail && !result.emailSent && (
        <p className="invite-dialog__notice" role="status">
          Email not sent (daily limit for this address) — copy the link instead
        </p>
      )}
      <label className="invite-dialog__field">
        <span className="invite-dialog__label">Invite link</span>
        <div className="invite-dialog__link-row">
          <input
            type="text"
            className="invite-dialog__input"
            readOnly
            value={result.link}
            data-testid="invite-link"
            aria-label="Invite link"
          />
          <button ref={copyRef} type="button" className="btn-ghost" onClick={() => void handleCopy()}>
            {copied === true ? "Copied" : "Copy"}
          </button>
        </div>
      </label>
      {copied === false && (
        <p className="invite-dialog__notice" role="status">
          Couldn't copy. Select the link and copy it manually.
        </p>
      )}
      <div className="invite-dialog__actions">
        <button type="button" className="invite-dialog__primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
