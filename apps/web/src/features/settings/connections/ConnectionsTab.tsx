import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { McpConnection } from "@tn/core/contracts";
import { ConfirmDialog, IconPlug } from "../../../common/ui/index.ts";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import { useAccount } from "../../account/index.ts";
import { OfflineNotice } from "../OfflineNotice.tsx";
import { SettingsBanner, SettingsList } from "../SettingRow.tsx";
import { isOfflineLoad, settingsErrorText } from "../offlineError.ts";
import { useLastAction } from "../useLastAction.ts";
import { ConnectGuide } from "./ConnectGuide.tsx";
import { EditConnectionDialog } from "./EditConnectionDialog.tsx";
import { connectionsStore } from "./store.ts";
import { useConnectionsStore } from "./useStore.ts";
import "./Connections.css";

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
}

function workspaceNames(connection: McpConnection): string {
  const names = connection.workspaces.map((w) => w.name).join(", ");
  return names === "" ? "No workspaces" : `Workspaces: ${names}`;
}

/** Settings → Connections: MCP clients the signed-in user has connected, with revoke. */
export function ConnectionsTab(): ReactElement {
  const { accountIndex, userId } = useAccount();
  const connections = useConnectionsStore((s) => s.connections);
  const loading = useConnectionsStore((s) => s.loading);
  const pendingIds = useConnectionsStore((s) => s.pendingIds);
  const error = useConnectionsStore((s) => s.error);
  const [revoking, setRevoking] = useState<McpConnection | null>(null);
  const [editing, setEditing] = useState<McpConnection | null>(null);

  // The store keeps its rows across loads, so only the last action says which kind of failure `error` is.
  const { wasRevoke, markRevoke, markLoad } = useLastAction(`${accountIndex}:${userId}`);
  const retry = (): void => {
    markLoad();
    void connectionsStore.actions.load();
  };

  useEffect(() => {
    const ctx = { account: accountIndex, userId };
    connectionsStore.actions.setContext(ctx);
    void connectionsStore.actions.load(ctx);
  }, [accountIndex, userId]);

  if (isOfflineLoad(error)) {
    return (
      <div className="connections-tab">
        <OfflineNotice onRetry={retry} />
      </div>
    );
  }

  // A failed load gets the banner with Retry, even over cached rows; a failed revoke gets the inline line.
  const loadFailed = error !== null && !wasRevoke;

  return (
    <div className="connections-tab">
      {loadFailed && (
        <SettingsBanner onRetry={retry}>{settingsErrorText(error)}</SettingsBanner>
      )}
      {error !== null && !loadFailed && (
        <p role="alert" className="connections-tab__error">
          {settingsErrorText(error)}
        </p>
      )}
      {loading && connections.length === 0 ? (
        <Skeleton label="Loading connections" className="connections-tab__skeleton" />
      ) : connections.length === 0 ? (
        !loadFailed && (
          <div className="connections-tab__empty">
            <p>No connected apps.</p>
            <p className="connections-tab__hint">Apps you connect, such as Claude, show up here.</p>
          </div>
        )
      ) : (
        <SettingsList>
          {connections.map((connection) => (
            <li key={connection.consentId} className="connections-tab__row">
              <span className="connections-tab__icon" aria-hidden="true">
                <IconPlug size={18} />
              </span>
              <div className="connections-tab__info">
                <span className="connections-tab__name">{connection.clientName}</span>
                <span className="connections-tab__meta">
                  {workspaceNames(connection)} · Connected {formatDate(connection.createdAt)}
                </span>
              </div>
              <div className="connections-tab__actions">
                <button
                  type="button"
                  className="settings-btn connections-tab__edit"
                  disabled={pendingIds.includes(connection.consentId)}
                  onClick={() => setEditing(connection)}
                >
                  Edit workspaces
                </button>
                <button
                  type="button"
                  className="settings-btn settings-btn--danger connections-tab__revoke"
                  disabled={pendingIds.includes(connection.consentId)}
                  onClick={() => setRevoking(connection)}
                >
                  Revoke
                </button>
              </div>
            </li>
          ))}
        </SettingsList>
      )}
      <ConnectGuide />
      {revoking !== null && (
        <ConfirmDialog
          title="Revoke connection?"
          description={`“${revoking.clientName}” will be signed out of your workspaces.`}
          confirmLabel="Revoke"
          danger
          onCancel={() => setRevoking(null)}
          onConfirm={() => {
            setRevoking(null);
            markRevoke();
            void connectionsStore.actions.revoke(revoking.consentId);
          }}
        />
      )}
      {editing !== null && <EditConnectionDialog connection={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
