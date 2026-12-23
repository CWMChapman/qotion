import { DISPLAY_NAME_MAX } from "@tn/core/contracts";
import { useRef, useState, type FormEvent, type ReactElement } from "react";
import { toastStore } from "../../../common/ui/index.ts";
import { accountActions, useAccountStore } from "../../account/index.ts";
import { SettingRow, SettingsGroup } from "../SettingRow.tsx";
import { Avatar } from "./Avatar.tsx";
import "./Account.css";

function validate(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Name can't be empty.";
  if (trimmed.length > DISPLAY_NAME_MAX) return `Name can be at most ${DISPLAY_NAME_MAX} characters.`;
  return null;
}

/** Settings → My account: the editable display name and the read-only sign-in email. */
export function AccountTab(): ReactElement {
  const user = useAccountStore((s) => s.current?.user ?? null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (user === null) return <p className="my-account__hint">Sign in to manage your account.</p>;

  const value = draft ?? user.name;
  const invalid = validate(value);
  const dirty = value.trim() !== user.name;
  const showInvalid = draft !== null && invalid !== null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (invalid !== null || !dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      await accountActions.rename(value.trim());
      setDraft(null);
      // Save unmounts once clean; keep focus in the dialog.
      inputRef.current?.focus();
      toastStore.show({ message: "Saved" });
    } catch {
      setError("Could not save your name. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form key={user.userId} className="my-account" onSubmit={(event) => void handleSubmit(event)} aria-label="My account">
      <SettingsGroup title="Profile">
        <div className="my-account__profile">
          <Avatar name={user.name} image={user.image} />
          <SettingRow label="Preferred name" htmlFor="my-account-name" description="How you appear to others">
            <input
              ref={inputRef}
              id="my-account-name"
              className="settings-input"
              type="text"
              value={value}
              maxLength={DISPLAY_NAME_MAX + 20}
              aria-invalid={showInvalid}
              aria-describedby="my-account-msg"
              onChange={(event) => setDraft(event.target.value)}
            />
            {dirty && (
              <button type="submit" className="settings-btn settings-btn--primary my-account__save" disabled={saving || invalid !== null}>
                {saving ? "Saving…" : "Save"}
              </button>
            )}
          </SettingRow>
        </div>
        <div id="my-account-msg" aria-live="polite">
          {showInvalid ? <p className="my-account__error">{invalid}</p> : null}
          {error !== null ? (
            <p className="my-account__error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </SettingsGroup>
      <SettingsGroup title="Sign-in">
        <SettingRow
          label="Email"
          description={
            <span className="my-account__email">{user.email === "" ? "Not available offline" : user.email}</span>
          }
        />
      </SettingsGroup>
    </form>
  );
}
