import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { ApiTokenInfo } from "@tn/core/contracts";
import { ConfirmDialog, IconKey } from "../../../common/ui/index.ts";
import { Skeleton } from "../../../common/ui/Skeleton.tsx";
import { useAccount } from "../../account/index.ts";
import { OfflineNotice } from "../OfflineNotice.tsx";
import { SettingsBanner, SettingsList } from "../SettingRow.tsx";
import { isOfflineLoad, settingsErrorText } from "../offlineError.ts";
import { useLastAction } from "../useLastAction.ts";
import { apiTokensStore } from "./store.ts";
import { useApiTokensStore } from "./useStore.ts";
import "./ApiTokens.css";

function formatDate(iso: string | null): string {
  if (iso === null) return "Never";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
}

const SCOPE_LABEL = { read: "Read only", read_write: "Read and write" } as const;

interface TokenRowProps {
  token: ApiTokenInfo;
  pending: boolean;
  onRevoke: (token: ApiTokenInfo) => void;
}

function TokenRow({ token, pending, onRevoke }: TokenRowProps): ReactElement {
  return (
    <li className="api-tokens-tab__row">
      <span className="api-tokens-tab__icon" aria-hidden="true">
        <IconKey size={18} />
      </span>
      <div className="api-tokens-tab__info">
        <span className="api-tokens-tab__name">{token.name}</span>
        <span className="api-tokens-tab__meta">
          {token.prefix}… · Created {formatDate(token.createdAt)} · Last used {formatDate(token.lastUsedAt)} ·{" "}
          {SCOPE_LABEL[token.scope]} · Expires {formatDate(token.expiresAt)}
        </span>
      </div>
      <button
        type="button"
        className="settings-btn settings-btn--danger api-tokens-tab__revoke"
        disabled={pending}
        onClick={() => onRevoke(token)}
      >
        Revoke
      </button>
    </li>
  );
}

interface TokenListProps {
  tokens: readonly ApiTokenInfo[];
  loading: boolean;
  loadFailed: boolean;
  pendingIds: readonly string[];
  onRevoke: (token: ApiTokenInfo) => void;
}

/** The tokens, or what stands in for them while loading or when there are none. */
function TokenList({ tokens, loading, loadFailed, pendingIds, onRevoke }: TokenListProps): ReactElement | null {
  if (loading && tokens.length === 0) return <Skeleton label="Loading API tokens" className="api-tokens-tab__skeleton" />;
  if (tokens.length === 0) {
    if (loadFailed) return null;
    return (
      <div className="api-tokens-tab__empty">
        <p>No active tokens.</p>
        <p className="api-tokens-tab__empty-hint">Create one to use the API from scripts.</p>
      </div>
    );
  }
  return (
    <SettingsList>
      {tokens.map((token) => (
        <TokenRow key={token.id} token={token} pending={pendingIds.includes(token.id)} onRevoke={onRevoke} />
      ))}
    </SettingsList>
  );
}

/** Settings → API tokens: personal tokens bound to the current workspace, revoke. Creating is the header action. */
export function ApiTokensTab(): ReactElement {
  const { accountIndex, userId, workspace } = useAccount();
  const tokens = useApiTokensStore((s) => s.tokens);
  const loading = useApiTokensStore((s) => s.loading);
  const pendingIds = useApiTokensStore((s) => s.pendingIds);
  const error = useApiTokensStore((s) => s.error);
  const [revoking, setRevoking] = useState<ApiTokenInfo | null>(null);

  // The store keeps its rows across loads, so only the last action says which kind of failure `error` is.
  const { wasRevoke, markRevoke, markLoad } = useLastAction(`${accountIndex}:${userId}:${workspace.id}`);
  const retry = (): void => {
    markLoad();
    void apiTokensStore.actions.load();
  };

  useEffect(() => {
    const ctx = { account: accountIndex, userId, workspaceId: workspace.id };
    apiTokensStore.actions.setContext(ctx);
    void apiTokensStore.actions.load(ctx);
  }, [accountIndex, userId, workspace.id]);

  if (isOfflineLoad(error)) {
    return (
      <div className="api-tokens-tab">
        <OfflineNotice onRetry={retry} />
      </div>
    );
  }

  // A failed load gets the banner with Retry, even over cached rows; a failed revoke gets the inline line.
  const loadFailed = error !== null && !wasRevoke;

  return (
    <div className="api-tokens-tab">
      {loadFailed && (
        <SettingsBanner onRetry={retry}>{settingsErrorText(error)}</SettingsBanner>
      )}
      {error !== null && !loadFailed && (
        <p role="alert" className="api-tokens-tab__error">
          {settingsErrorText(error)}
        </p>
      )}
      <TokenList
        tokens={tokens}
        loading={loading}
        loadFailed={loadFailed}
        pendingIds={pendingIds}
        onRevoke={setRevoking}
      />
      {revoking !== null && (
        <ConfirmDialog
          title="Revoke token?"
          description={`“${revoking.name}” will stop working immediately.`}
          confirmLabel="Revoke"
          danger
          onCancel={() => setRevoking(null)}
          onConfirm={() => {
            setRevoking(null);
            markRevoke();
            void apiTokensStore.actions.revoke(revoking.id);
          }}
        />
      )}
    </div>
  );
}
