import { useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type RefObject } from "react";
import type { UpdateWorkspaceRequest, WorkspaceSummary } from "@tn/core/contracts";
import { ApiError, fieldErrors, type FieldErrors } from "../../../common/api/index.ts";
import { OFFLINE_UNSUPPORTED, isOfflineError } from "../../../common/offline/errors.ts";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import { IconPage, toastStore } from "../../../common/ui/index.ts";
import { accountActions, useAccount, useAccountStore } from "../../account/index.ts";
import { useOfflineStore } from "../../offline/index.ts";
import { PageIconPicker } from "../../page/index.ts";
import { OfflineNotice } from "../OfflineNotice.tsx";
import { isOfflineLoad, settingsErrorText } from "../offlineError.ts";
import { SettingRow, SettingsBanner } from "../SettingRow.tsx";
import { workspaceApi, type WorkspaceContext } from "./api.ts";
import { DangerZone } from "./DangerZone.tsx";
import { ExportRow } from "./ExportRow.tsx";
import "./Workspace.css";

const FORM_ERROR_ID = "workspace-settings-error";

/** The icon button with its emoji picker; picking only changes the form, Save persists it. */
function IconField({ icon, invalid, onChange }: { icon: string; invalid: boolean; onChange: (v: string) => void }): ReactElement {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <SettingRow label="Icon" description="Shown in the sidebar and switcher">
      <button
        type="button"
        className="settings-icon-button"
        aria-label="Change workspace icon"
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        aria-describedby={invalid ? FORM_ERROR_ID : undefined}
        onClick={(e) => setAnchor(anchor === null ? e.currentTarget : null)}
      >
        {icon === "" ? (
          <span className="workspace-settings__no-icon">
            <IconPage size={18} />
          </span>
        ) : (
          <span className="workspace-settings__emoji">{icon}</span>
        )}
      </button>
      {icon !== "" && (
        <button type="button" className="settings-icon-remove" onClick={() => onChange("")}>
          Remove
        </button>
      )}
      {anchor !== null && (
        <PageIconPicker
          anchor={anchor}
          currentIcon={icon === "" ? null : icon}
          onSelect={(next) => onChange(next ?? "")}
          onClose={() => setAnchor(null)}
        />
      )}
    </SettingRow>
  );
}

/** Offline errors stay as their code, so the load path can tell "not cached" apart. */
function errorMessage(err: unknown): string {
  if (isOfflineError(err)) return err.code;
  if (err instanceof Error) return err.message;
  return "Could not update workspace";
}

/** A save that never reached the server needs a connection. */
function saveErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === "NETWORK") return OFFLINE_UNSUPPORTED;
  return errorMessage(err);
}

function renderReadOnly(name: string, icon: string | null): ReactElement {
  return (
    <>
      <SettingRow label="Name" description={name} />
      <SettingRow label="Icon" description={icon ?? <span className="workspace-settings__none">No icon</span>} />
      <p className="workspace-settings__hint">Only owners and admins can change these.</p>
    </>
  );
}

function WorkspaceForm({ nameRef, ...opts }: {
  name: string;
  icon: string;
  dirty: boolean;
  saving: boolean;
  online: boolean;
  onNameChange: (v: string) => void;
  onIconChange: (v: string) => void;
  invalid: FieldErrors;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  nameRef: RefObject<HTMLInputElement | null>;
}): ReactElement {
  const nameId = useId();
  return (
    <form onSubmit={opts.onSubmit}>
      <SettingRow label="Name" htmlFor={nameId}>
        <input
          id={nameId}
          ref={nameRef}
          type="text"
          className="workspace-settings__input settings-input"
          value={opts.name}
          onChange={(e) => opts.onNameChange(e.target.value)}
          maxLength={80}
          required
          aria-invalid={opts.invalid["name"] !== undefined}
          aria-describedby={opts.invalid["name"] === undefined ? undefined : FORM_ERROR_ID}
        />
      </SettingRow>
      <IconField icon={opts.icon} invalid={opts.invalid["icon"] !== undefined} onChange={opts.onIconChange} />
      {opts.dirty && (
        <div className="workspace-settings__actions">
          <button
            type="submit"
            className="workspace-settings__save settings-btn settings-btn--primary"
            disabled={opts.saving || !opts.online || opts.name.trim().length === 0}
          >
            {opts.saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </form>
  );
}

/** The save or load error; while the form is offline, why saving is disabled. */
function FormError({ error, saveBlocked }: { error: string | null; saveBlocked: boolean }): ReactElement | null {
  const shown = saveBlocked ? OFFLINE_UNSUPPORTED : error;
  if (shown === null) return null;
  return (
    <p className="workspace-settings__error" id={FORM_ERROR_ID} role="alert">
      {settingsErrorText(shown)}
    </p>
  );
}

/** What a person can do with the whole workspace, whatever their role. */
function WorkspaceActions({ ctx, summary, online }: { ctx: WorkspaceContext; summary: WorkspaceSummary; online: boolean }): ReactElement {
  return (
    <>
      <ExportRow ctx={ctx} name={summary.name} online={online} />
      {summary.kind === "shared" && <DangerZone />}
    </>
  );
}

/** What stands in for the form until the workspace is here. */
function LoadState({ loading, error, onRetry }: { loading: boolean; error: string | null; onRetry: () => void }): ReactElement {
  let body = <Skeleton label="Loading workspace" />;
  if (isOfflineLoad(error)) body = <OfflineNotice onRetry={onRetry} />;
  else if (!loading) {
    body = <SettingsBanner onRetry={onRetry}>{settingsErrorText(error ?? "Could not load workspace")}</SettingsBanner>;
  }
  return <div className="workspace-settings">{body}</div>;
}

/** Settings → Workspace tab: name + icon edit for owner/admin, read-only for members. */
export function WorkspaceTab(): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [name, setName] = useState(workspace.name);
  const [icon, setIcon] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<FieldErrors>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const online = useOfflineStore((s) => s.online);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    workspaceApi
      .getWorkspace({ account: accountIndex, userId, workspaceId: workspace.id })
      .then((ws) => {
        if (cancelled) return;
        setSummary(ws);
        setName(ws.name);
        setIcon(ws.icon ?? "");
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountIndex, userId, workspace.id, attempt]);

  const live = useAccountStore((s) => s.workspace?.workspace ?? null);

  // A rename made elsewhere reaches the store; show it unless the user has edited that field.
  const stored = useRef(live);
  useEffect(() => {
    const seen = stored.current;
    stored.current = live;
    if (summary === null || live === null || seen === null) return;
    if (seen.name === live.name && seen.icon === live.icon) return;
    setSummary({ ...summary, name: live.name, icon: live.icon });
    setName((current) => (current === summary.name ? live.name : current));
    setIcon((current) => (current === (summary.icon ?? "") ? (live.icon ?? "") : current));
  }, [live, summary]);

  const canEdit = summary !== null && (summary.role === "owner" || summary.role === "admin");

  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!canEdit || trimmedName.length === 0 || saving) return;
    // Send only what the user changed, so a stale form never reverts another tab's edit.
    const nextIcon = icon === "" ? null : icon;
    const patch: UpdateWorkspaceRequest = {
      ...(trimmedName !== summary.name && { name: trimmedName }),
      ...(nextIcon !== summary.icon && { icon: nextIcon }),
    };
    // Read before saving: disabling the focused button can already drop focus to the body.
    const fromSave = document.activeElement?.classList.contains("workspace-settings__save") === true;
    // A successful save unmounts Save; keep focus inside the dialog unless the user moved on.
    const keepFocus = (): void => {
      const now = document.activeElement;
      if (fromSave && (now === document.body || now?.classList.contains("workspace-settings__save"))) nameRef.current?.focus();
    };
    if (Object.keys(patch).length === 0) {
      keepFocus();
      setName(summary.name);
      toastStore.show({ message: "Saved" });
      return;
    }
    setSaving(true);
    setError(null);
    setInvalid({});
    try {
      const updated = await workspaceApi.updateWorkspace(
        { account: accountIndex, userId, workspaceId: workspace.id },
        patch,
      );
      setSummary(updated);
      setName(updated.name);
      setIcon(updated.icon ?? "");
      accountActions.patchWorkspace(updated);
      keepFocus();
      toastStore.show({ message: "Saved" });
    } catch (err) {
      setError(saveErrorMessage(err));
      setInvalid(fieldErrors(err));
    } finally {
      setSaving(false);
    }
  }

  function retryLoad(): void {
    setError(null);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  if (loading || summary === null || isOfflineLoad(error)) {
    return <LoadState loading={loading} error={error} onRetry={retryLoad} />;
  }

  const dirty = name !== summary.name || icon !== (summary.icon ?? "");

  return (
    <div className="workspace-settings">
      {canEdit ? (
        <>
          <WorkspaceForm
            name={name}
            icon={icon}
            dirty={dirty || saving}
            saving={saving}
            online={online}
            invalid={invalid}
            onNameChange={setName}
            onIconChange={setIcon}
            onSubmit={(e) => void handleSubmit(e)}
            nameRef={nameRef}
          />
          <FormError error={error} saveBlocked={!online} />
        </>
      ) : (
        renderReadOnly(summary.name, summary.icon)
      )}
      <WorkspaceActions ctx={{ account: accountIndex, userId, workspaceId: workspace.id }} summary={summary} online={online} />
    </div>
  );
}
