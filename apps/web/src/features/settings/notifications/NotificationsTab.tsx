import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  DEFAULT_NOTIFICATION_PREFS,
  NotificationPrefs,
  type PushConfig,
} from "@tn/core/contracts";
import { ApiError } from "../../../common/api/index.ts";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import { useAccountStore } from "../../account/index.ts";
import {
  disablePush,
  enablePush,
  isPushSubscribed,
  notificationsApi,
} from "../../notifications/index.ts";
import { OfflineNotice } from "../OfflineNotice.tsx";
import { isOfflineLoad, settingsErrorText } from "../offlineError.ts";
import { SettingRow, SettingsBanner, SettingsGroup } from "../SettingRow.tsx";
import { resolveLocalZone } from "../../../common/time/localZone.ts";
import { saveChange, useRefreshOnVisible, type Stored } from "./savePrefs.ts";
import "./NotificationsTab.css";

type DeliveryLevel = NotificationPrefs["push"];
/** The row a save or device error is shown under. */
type RowId = "muted" | "push" | "email" | "digest" | "device";

const LEVELS: ReadonlyArray<{ id: DeliveryLevel; label: string }> = [
  { id: "all", label: "All activity" },
  { id: "mentions", label: "Mentions only" },
  { id: "off", label: "Off" },
];

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Could not update notification settings";
}

const CHANGED_ELSEWHERE = "Settings changed elsewhere — reloaded";

function useNotificationSettingsState() {
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const account = current?.index ?? null;
  const userId = current?.user.userId ?? null;
  const workspaceId = workspace?.workspace.id ?? null;

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);
  const [version, setVersion] = useState(0);
  const [pushConfig, setPushConfig] = useState<PushConfig | null>(null);
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ row: RowId; message: string } | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // `writes` outdates a background refetch that started before the latest save.
  const savingRef = useRef(false);
  const writes = useRef(0);

  const activeKey =
    account !== null && userId !== null && workspaceId !== null ? `${account}:${userId}:${workspaceId}:${attempt}` : null;
  const loading = activeKey !== null && loadedKey !== activeKey;

  useEffect(() => {
    if (account === null || userId === null || workspaceId === null || activeKey === null) return;
    let cancelled = false;
    const ctx = { account, userId, workspaceId };
    void Promise.all([
      notificationsApi.getPrefs(ctx),
      notificationsApi.getPushConfig({ account, userId }),
      isPushSubscribed({ account, userId }),
    ])
      .then(([prefsRes, configRes, subscribed]) => {
        if (cancelled) return;
        setPrefs(prefsRes.prefs);
        setVersion(prefsRes.version);
        setPushConfig(configRes);
        setDeviceSubscribed(subscribed);
        setLoadError(null);
        setSaveError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoadedKey(activeKey);
      });
    return () => {
      cancelled = true;
    };
  }, [account, userId, workspaceId, activeKey]);

  useRefreshOnVisible({ account, userId, workspaceId, savingRef, writes }, { setPrefs, setVersion });

  const savePrefs = (patch: Partial<NotificationPrefs>): void => {
    if (account === null || userId === null || workspaceId === null || savingRef.current) return;
    const ctx = { account, userId, workspaceId };
    savingRef.current = true;
    writes.current += 1;
    setPrefs({ ...prefs, ...patch, zone: resolveLocalZone() });
    setSaving(true);
    setSaveError(null);
    const row: RowId = "muted" in patch ? "muted" : "push" in patch ? "push" : "email" in patch ? "email" : "digest";
    const fail = (message: string): void => setSaveError({ row, message });

    // The last values known to be on the server, shown again if the save fails.
    let server: Stored = { prefs, version };
    const onServer = (stored: Stored): void => {
      server = stored;
      setVersion(stored.version);
    };
    void saveChange(ctx, patch, { known: server, onServer })
      .then((saved) => {
        setPrefs(server.prefs);
        if (!saved) fail(CHANGED_ELSEWHERE);
      })
      .catch((err) => {
        setPrefs(server.prefs);
        fail(errorMessage(err));
      })
      .finally(() => {
        savingRef.current = false;
        setSaving(false);
      });
  };

  const toggleDevicePush = (): void => {
    if (account === null || userId === null || pushBusy) return;
    setPushBusy(true);
    setPushStatus(null);
    setSaveError(null);
    const ctx = { account, userId };
    const op = deviceSubscribed
      ? disablePush(ctx).then(() => {
          setDeviceSubscribed(false);
          setPushStatus("Push disabled on this device.");
        })
      : enablePush(ctx).then((res) => {
          if (res.status === "enabled") {
            setDeviceSubscribed(true);
            setPushStatus("Push enabled on this device.");
          } else if (res.status === "denied") {
            setPushStatus("Browser notification permission was denied.");
          } else {
            setPushStatus("Push notifications are not configured on this server.");
          }
        });
    void op
      .catch((err) => setSaveError({ row: "device", message: errorMessage(err) }))
      .finally(() => setPushBusy(false));
  };

  const retry = (): void => setAttempt((n) => n + 1);

  return { retry, prefs, pushConfig, deviceSubscribed, loading, saving, pushBusy, loadError, saveError, pushStatus, savePrefs, toggleDevicePush };
}

type SettingsState = ReturnType<typeof useNotificationSettingsState>;

function RowError({ row, error }: { row: RowId; error: SettingsState["saveError"] }): ReactElement | null {
  if (error?.row !== row) return null;
  return (
    <div className="notif-settings__error" role="alert">
      {settingsErrorText(error.message)}
    </div>
  );
}

function LevelRow({ row, label, description, state }: {
  row: "push" | "email";
  label: string;
  description: string;
  state: SettingsState;
}): ReactElement {
  const id = `notif-${row}`;
  const hint = state.prefs.muted ? "Off while this workspace is muted" : description;
  return (
    <>
      <SettingRow label={label} htmlFor={id} description={<span id={`${id}-hint`}>{hint}</span>}>
        <select
          id={id}
          className="settings-select notif-settings__option"
          value={state.prefs[row]}
          disabled={state.prefs.muted}
          aria-busy={state.saving}
          aria-describedby={`${id}-hint`}
          onChange={(e) => state.savePrefs({ [row]: NotificationPrefs.shape[row].parse(e.target.value) })}
        >
          {LEVELS.map((level) => (
            <option key={level.id} value={level.id}>
              {level.label}
            </option>
          ))}
        </select>
      </SettingRow>
      <RowError row={row} error={state.saveError} />
    </>
  );
}

function ToggleRow({ row, label, description, disabled, state }: {
  row: "muted" | "digest";
  label: string;
  description: string;
  disabled?: boolean;
  state: SettingsState;
}): ReactElement {
  const id = `notif-${row}`;
  return (
    <>
      <SettingRow label={label} htmlFor={id} description={<span id={`${id}-hint`}>{description}</span>}>
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="settings-switch"
          checked={state.prefs[row]}
          disabled={disabled}
          aria-busy={state.saving}
          aria-describedby={`${id}-hint`}
          onChange={(e) => state.savePrefs({ [row]: e.target.checked })}
        />
      </SettingRow>
      <RowError row={row} error={state.saveError} />
    </>
  );
}

function DeviceRow({ state }: { state: SettingsState }): ReactElement {
  const configured = state.pushConfig?.enabled === true;
  const current = state.deviceSubscribed ? "Push is on for this device." : "Push is off for this device.";
  const status = configured ? (state.pushStatus ?? current) : "Not configured on this server";
  return (
    <>
      <SettingRow label="This device" description={<span role="status">{status}</span>}>
        <button type="button" className="settings-btn" disabled={!configured || state.pushBusy} onClick={state.toggleDevicePush}>
          {state.deviceSubscribed ? "Disable" : "Enable"}
        </button>
      </SettingRow>
      <RowError row="device" error={state.saveError} />
    </>
  );
}

/** Workspace notification preferences and per-device Web Push controls. */
export function NotificationsTab(): ReactElement {
  const s = useNotificationSettingsState();
  const workspaceName = useAccountStore((state) => state.workspace?.workspace.name ?? "this workspace");
  if (s.loading) return <Skeleton label="Loading notifications" />;
  if (isOfflineLoad(s.loadError)) return <OfflineNotice onRetry={s.retry} />;
  if (s.loadError !== null) return <SettingsBanner onRetry={s.retry}>{settingsErrorText(s.loadError)}</SettingsBanner>;

  const digestHint = s.prefs.muted ? "Off while this workspace is muted" : "A summary each morning";
  return (
    <div className="notif-settings">
      <SettingsGroup title="Workspace">
        <ToggleRow row="muted" label="Mute this workspace" description={`Pause push and email from ${workspaceName} (Inbox still collects)`} state={s} />
      </SettingsGroup>
      <SettingsGroup title="Push">
        <LevelRow row="push" label="Push notifications" description="What sends a push" state={s} />
        <DeviceRow state={s} />
      </SettingsGroup>
      <SettingsGroup title="Email">
        <LevelRow row="email" label="Email notifications" description="What sends you an email" state={s} />
        <ToggleRow row="digest" label="Daily digest" description={`${digestHint} · Time zone: ${s.prefs.zone}`} disabled={s.prefs.muted} state={s} />
      </SettingsGroup>
    </div>
  );
}
