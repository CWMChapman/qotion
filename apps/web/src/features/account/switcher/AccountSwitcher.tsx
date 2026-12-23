import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import { Link, useLocation, withQuery } from "../../../common/routing/index.ts";
import { CheckMark, IconChevronDown, IconPlus, MenuSeparator, Popover, useAnchor } from "../../../common/ui/index.ts";
import { initialOf } from "../../../common/text/initial.ts";
import { useAccount, useAccountStore } from "../useStore.ts";
import { CreateWorkspaceDialog } from "./CreateWorkspaceDialog.tsx";
import { type SwitcherAccount, switcherActions } from "./store.ts";
import { useMenuKeys } from "./useMenuKeys.ts";
import { useSignOut } from "./useSignOut.ts";
import { useUnsyncedConfirm } from "./useUnsyncedConfirm.tsx";
import { useSwitcherStore } from "./useStore.ts";
import { WorkspaceShortcuts } from "./WorkspaceShortcuts.tsx";
import "./AccountSwitcher.css";

const OFFLINE_NOTICE = "You're offline. Logging out needs a connection — your unsynced changes stay on this device.";

function workspaceInitial(name: string, icon: string | null): string {
  if (icon !== null && icon !== "") return icon;
  return initialOf(name, "W");
}

interface AccountSectionProps {
  account: SwitcherAccount;
  activeUserId: string;
  activeWorkspaceId: string;
  busy: boolean;
  onNavigate: () => void;
  onSignOut: (userId: string) => void;
}

function AccountSection({
  account,
  activeUserId,
  activeWorkspaceId,
  busy,
  onNavigate,
  onSignOut,
}: AccountSectionProps): ReactElement {
  // An offline boot only remembers the name.
  const label = account.email || account.name;
  return (
    <div className="account-switcher__section" role="group" aria-label={label}>
      <div className="account-switcher__header">
        <span className="account-switcher__email">{label}</span>
        <button
          type="button"
          className="account-switcher__logout"
          aria-label={`Log out ${label}`}
          disabled={busy}
          onClick={() => onSignOut(account.userId)}
        >
          Log out
        </button>
      </div>
      {account.status === "error" ? (
        <div className="account-switcher__error" role="alert">
          Could not load workspaces
        </div>
      ) : (
        account.workspaces.map((ws) => {
          const isCurrent = account.userId === activeUserId && ws.id === activeWorkspaceId;
          return (
            <Link
              key={`${account.index}-${ws.id}`}
              to={`/u/${account.index}/w/${ws.slug}`}
              replace
              className={isCurrent ? "account-switcher__ws account-switcher__ws--active" : "account-switcher__ws"}
              onClick={onNavigate}
            >
              <span className="ws-avatar">{workspaceInitial(ws.name, ws.icon)}</span>
              <span className="account-switcher__ws-name">{ws.name}</span>
              {isCurrent && (
                <span className="account-switcher__ws-check" aria-label="Current workspace">
                  <CheckMark />
                </span>
              )}
            </Link>
          );
        })
      )}
    </div>
  );
}

function OfflineNotice(): ReactElement {
  return (
    <div className="account-switcher__status" role="status">
      {OFFLINE_NOTICE}{" "}
      <button type="button" className="account-switcher__action" onClick={() => void switcherActions.load()}>
        Retry
      </button>
    </div>
  );
}

/** Workspace and multi-account switcher button + popover + create workspace dialog. */
export function AccountSwitcher(): ReactElement {
  const active = useAccount();
  const workspaceIcon = useAccountStore((s) => s.workspace?.workspace.icon ?? null);
  const accounts = useSwitcherStore((s) => s.accounts);
  const status = useSwitcherStore((s) => s.status);
  const offline = status === "offline";
  const { pathname, search } = useLocation();
  const anchor = useAnchor();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const handleToggle = (e: SyntheticEvent<HTMLElement>) => {
    const opening = !anchor.isOpen;
    anchor.toggle(e);
    if (opening) void switcherActions.load();
  };

  const handlePopoverClose = useCallback(() => {
    anchor.close();
    triggerRef.current?.focus();
  }, [anchor]);

  const { signOutError, signingOut, handleSignOut, handleSignOutAll } = useSignOut(active, anchor.close);

  // The popover is portaled to <body>: move focus into it so keyboard users can reach the log-out buttons.
  useEffect(() => {
    if (!anchor.isOpen) return;
    const pop = document.querySelector<HTMLElement>(".account-switcher__popover");
    if (pop === null) return;
    pop.tabIndex = -1;
    // Only claim focus while it is still outside the items (never jump a user who already tabbed on).
    if (document.activeElement !== null && document.activeElement !== pop && pop.contains(document.activeElement)) return;
    const first = pop.querySelector<HTMLElement>(".account-switcher__ws--active") ?? pop.querySelector<HTMLElement>(".account-switcher__ws");
    (first ?? pop).focus();
  }, [anchor.isOpen, status]);

  useMenuKeys(anchor.isOpen, anchor.close);

  const unsynced = useUnsyncedConfirm({ anchor, triggerRef, handleSignOut, handleSignOutAll });

  const handleOpenCreate = () => {
    anchor.close();
    setCreateOpen(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="sb-switcher account-switcher__trigger"
        aria-haspopup="dialog"
        aria-expanded={anchor.isOpen}
        onClick={handleToggle}
      >
        <span className="ws-avatar">{workspaceInitial(active.workspace.name, workspaceIcon)}</span>
        <span className="ws-name">{active.workspace.name}</span>
        <IconChevronDown size={12} className="ws-caret" />
      </button>

      {anchor.isOpen && (
        <Popover anchor={anchor.anchor} onClose={handlePopoverClose} width={280} className="account-switcher__popover">
          <WorkspaceShortcuts
            base={`/u/${active.accountIndex}/w/${active.workspace.slug}`}
            onNavigate={anchor.close}
          />
          {status === "loading" && accounts.length === 0 && (
            <div className="account-switcher__status">Loading accounts…</div>
          )}
          {status === "error" && accounts.length === 0 && (
            <div className="account-switcher__error" role="alert">
              Could not load accounts.{" "}
              <button type="button" className="account-switcher__action" onClick={() => void switcherActions.load()}>
                Retry
              </button>
            </div>
          )}
          {offline && <OfflineNotice />}
          {accounts.map((account, idx) => (
            <div key={account.userId}>
              {idx > 0 && <MenuSeparator />}
              <AccountSection
                account={account}
                activeUserId={active.userId}
                busy={signingOut || offline}
                activeWorkspaceId={active.workspace.id}
                onNavigate={anchor.close}
                onSignOut={(id) => void handleSignOut(id).then((result) => unsynced.hold(id, result))}
              />
            </div>
          ))}
          <MenuSeparator />
          <div className="account-switcher__actions">
            <button type="button" className="account-switcher__action" onClick={handleOpenCreate}>
              <IconPlus size={14} />
              <span>Create workspace</span>
            </button>
            <Link to={withQuery("/sign-in", { next: `${pathname}${search}` })} className="account-switcher__action" onClick={anchor.close}>
              <IconPlus size={14} />
              <span>Add another account</span>
            </Link>
            {accounts.length > 1 && (
              <button
                type="button"
                className="account-switcher__action"
                disabled={signingOut || offline}
                onClick={() => void handleSignOutAll().then((result) => unsynced.hold(null, result))}
              >
                <span>Log out of all accounts</span>
              </button>
            )}
          </div>
          {signOutError !== null && (
            <div className="account-switcher__error" role="alert">
              {signOutError}
            </div>
          )}
        </Popover>
      )}

      {unsynced.dialog}

      <CreateWorkspaceDialog
        open={createOpen}
        accountIndex={active.accountIndex}
        onClose={() => {
          setCreateOpen(false);
          triggerRef.current?.focus();
        }}
      />
    </>
  );
}
