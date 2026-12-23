import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactElement, ReactNode, RefObject } from "react";
import type { ApiTokenScope, CreateApiTokenRequest, CreateApiTokenResponse } from "@tn/core/contracts";
import { copyText } from "../../../../common/clipboard/copyText.ts";
import { settingsErrorText } from "../../offlineError.ts";
import { DialogSheet, useSheetDialog } from "../../../../common/ui/index.ts";
import { describeTokenError } from "../store.ts";
import { fieldErrors } from "../../../../common/api/index.ts";

interface CreateTokenDialogProps {
  onCreate(input: CreateApiTokenRequest): Promise<CreateApiTokenResponse>;
  onClose(): void;
}

function toInput(name: string, scope: ApiTokenScope, expiryDate: string): CreateApiTokenRequest {
  const input: CreateApiTokenRequest = { name: name.trim(), scope };
  if (expiryDate !== "") input.expiresAt = `${expiryDate}T23:59:59.000Z`;
  return input;
}

const END_OF_DAY_MS = (24 * 60 * 60 - 1) * 1000;

/**
 * The latest pickable expiry. A picked day is sent as 23:59:59 UTC and the server allows at most one year
 * from now, so this is the last UTC day that ends within that limit.
 */
function latestExpiry(): string {
  const limit = new Date();
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  return new Date(limit.getTime() - END_OF_DAY_MS).toISOString().slice(0, 10);
}

/** The earliest pickable expiry, as the date input wants it: tomorrow on this device's calendar. */
function tomorrowLocal(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

interface TokenDialogFrameProps {
  mobile: boolean;
  dialogRef: RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
  children: ReactNode;
}

/** A centred card on desktop, a bottom sheet on mobile. */
function TokenDialogFrame({ mobile, dialogRef, onDismiss, children }: TokenDialogFrameProps): ReactElement {
  if (mobile) {
    return (
      <DialogSheet dialogRef={dialogRef} labelledBy="token-dialog-title" onDismiss={onDismiss}>
        {children}
      </DialogSheet>
    );
  }
  return (
    <div
      ref={dialogRef}
      className="token-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="token-dialog-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <div className="token-dialog__panel">{children}</div>
    </div>
  );
}

/**
 * Feature-local dialog. The secret lives only in this component's state: it is shown once, and closing the
 * dialog unmounts it, so the token is gone from memory with the dialog.
 */
export function CreateTokenDialog({ onCreate, onClose }: CreateTokenDialogProps): ReactElement {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiTokenScope>("read");
  const [expiryDate, setExpiryDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameRejected, setNameRejected] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Closing mid-request would lose the secret the server is about to return.
  const { mobile, dialogRef } = useSheetDialog(() => {
    if (!busy) onClose();
  });
  // A stray click must not discard a shown, uncopied secret.
  // `true` tells the sheet's Back handling that the dialog stayed open, so it keeps its history entry.
  const dismiss = (): true | void => {
    if (busy || token !== null) return true;
    onClose();
  };

  const copyRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (token !== null) copyRef.current?.focus();
  }, [token]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (name.trim() === "" || busy) return;
    setBusy(true);
    setError(null);
    setNameRejected(false);
    try {
      const res = await onCreate(toInput(name, scope, expiryDate));
      setToken(res.token);
    } catch (err) {
      setNameRejected(fieldErrors(err)["name"] !== undefined);
      setError(settingsErrorText(describeTokenError(err, "create")));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (): Promise<void> => {
    if (token === null) return;
    if (await copyText(token)) setCopied(true);
    else setError("Could not copy. Select the token and copy it manually.");
  };

  const content = (
    <>
      <h3 id="token-dialog-title" className="token-dialog__title">
        {token === null ? "Create API token" : "Token created"}
      </h3>
      {token === null ? (
        <form onSubmit={(event) => void handleSubmit(event)} className="token-dialog__form">
          <label className="token-dialog__field">
            <span>Name</span>
            <input
              value={name}
              maxLength={64}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={nameRejected}
              aria-describedby={nameRejected ? "token-dialog-error" : undefined}
              required
            />
          </label>
          <label className="token-dialog__field">
            <span>Access</span>
            <select value={scope} onChange={(e) => setScope(e.target.value === "read_write" ? "read_write" : "read")}>
              <option value="read">Read only</option>
              <option value="read_write">Read and write</option>
            </select>
          </label>
          <label className="token-dialog__field">
            <span>Expires on (optional)</span>
            <input
              type="date"
              min={tomorrowLocal()}
              max={latestExpiry()}
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
            />
          </label>
          {error !== null && <p id="token-dialog-error" role="alert" className="token-dialog__error">{error}</p>}
          <div className="token-dialog__actions dialog-sheet__actions">
            <button type="button" className="token-dialog__btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="token-dialog__btn token-dialog__btn--primary" disabled={busy || name.trim() === ""}>
              Create token
            </button>
          </div>
        </form>
      ) : (
        <div className="token-dialog__form">
          <p className="token-dialog__hint">Copy this token now. It will not be shown again.</p>
          <code className="token-dialog__secret">{token}</code>
          {error !== null && <p role="alert" className="token-dialog__error">{error}</p>}
          <div className="token-dialog__actions dialog-sheet__actions">
            <button ref={copyRef} type="button" className="token-dialog__btn" onClick={() => void handleCopy()}>
              {copied ? "Copied" : "Copy"}
            </button>
            <button type="button" className="token-dialog__btn token-dialog__btn--primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
  return (
    <TokenDialogFrame mobile={mobile} dialogRef={dialogRef} onDismiss={dismiss}>
      {content}
    </TokenDialogFrame>
  );
}
