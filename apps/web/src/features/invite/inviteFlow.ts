import type { DeviceAccount, PreviewInvitationResponse } from "@tn/core/contracts";
import { api } from "../../common/api/index.ts";
import { navigate } from "../../common/routing/index.ts";
import { previewInvitation } from "./api.ts";
import {
  SIGN_IN_FOR_INVITE,
  mapInviteError,
  previewAsInvited,
  previewStatusMessage,
  type InviteErrorState,
  type InvitePhase,
} from "./inviteState.ts";
import { clearToken, isTokenInMemoryOnly } from "./pendingToken.ts";

export interface InviteSetters {
  setErrorState: (state: InviteErrorState | null) => void;
  setPhase: (phase: InvitePhase) => void;
  setPreview: (preview: PreviewInvitationResponse | null) => void;
}

export interface RunPreviewOptions {
  token: string;
  account: DeviceAccount;
  cancelled: () => boolean;
  /** The latest-preview sequence ref. */
  seq: { current: number };
  setters: InviteSetters;
}

/** Previews the invite as one account; only the latest preview may apply. */
export async function runPreview(opts: RunPreviewOptions): Promise<PreviewInvitationResponse | null> {
  const { setters } = opts;
  setters.setErrorState(null);
  const seq = ++opts.seq.current;
  const stale = (): boolean => opts.cancelled() || seq !== opts.seq.current;
  try {
    const res = await previewInvitation(opts.token, { account: opts.account.index, userId: opts.account.userId });
    if (stale()) return null;
    const statusMsg = previewStatusMessage(res.status);
    if (statusMsg !== null) {
      clearToken();
      setters.setErrorState({ message: statusMsg, terminal: true, showSwitchAccount: false });
      setters.setPhase("terminal-error");
      return null;
    }
    setters.setPreview(res);
    setters.setPhase("ready");
    return res;
  } catch (err) {
    if (stale()) return null;
    const mapped = mapInviteError(err, null);
    if (mapped.terminal) clearToken();
    setters.setErrorState(mapped);
    setters.setPhase(mapped.terminal ? "terminal-error" : "ready");
    return null;
  }
}

export interface BootOptions extends InviteSetters {
  token: string;
  isCancelled: () => boolean;
  setAccounts: (accounts: readonly DeviceAccount[]) => void;
  preview: (account: DeviceAccount) => Promise<PreviewInvitationResponse | null>;
}

/** Loads the device accounts, sends a signed-out visitor to sign-in, then previews as the invited account. */
export async function bootInvite(opts: BootOptions): Promise<void> {
  try {
    const list = await api().accounts.list();
    if (opts.isCancelled()) return;
    if (list.length === 0) {
      if (isTokenInMemoryOnly()) {
        opts.setPhase("storage-unavailable");
        return;
      }
      navigate(SIGN_IN_FOR_INVITE, { replace: true });
      return;
    }
    opts.setAccounts(list);
    await previewAsInvited(list, opts.preview);
  } catch (err) {
    if (opts.isCancelled()) return;
    opts.setErrorState(mapInviteError(err, null));
    opts.setPhase("ready");
  }
}
