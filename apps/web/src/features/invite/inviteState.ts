import type { DeviceAccount, PreviewInvitationResponse } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { withQuery } from "../../common/routing/index.ts";

export interface InviteErrorState {
  message: string;
  terminal: boolean;
  showSwitchAccount: boolean;
}

export type InvitePhase = "loading" | "no-invite" | "storage-unavailable" | "ready" | "terminal-error" | "declined";

/** The account choices and the Join/Decline availability, kept in one object (props stay few). */
export interface InvitePicker {
  accounts: readonly DeviceAccount[];
  selectedIndex: number;
  canJoin: boolean;
}

export interface InviteHandlers {
  onAccountChange: (index: number) => void;
  onJoin: () => void;
  onDecline: () => void;
}

export const SIGN_IN_FOR_INVITE = withQuery("/sign-in", { next: "/invite" });

const INVALID_INVITE = "This invite link is invalid or has expired";

export function mapInviteError(err: unknown, emailHint: string | null): InviteErrorState {
  if (err instanceof ApiError) {
    switch (err.code) {
      // VALIDATION_FAILED: a malformed token never gets as far as an invitation lookup.
      case "INVITE_INVALID":
      case "INVITE_REVOKED":
      case "INVITE_EXPIRED":
      case "VALIDATION_FAILED":
        return { message: INVALID_INVITE, terminal: true, showSwitchAccount: false };
      case "INVITE_USED":
        return { message: "This invite was already used", terminal: true, showSwitchAccount: false };
      case "INVITE_EMAIL_MISMATCH":
        return {
          message: `This invite is for ${emailHint ?? "another email"}. Switch account`,
          terminal: false,
          showSwitchAccount: true,
        };
      default:
        return { message: err.message, terminal: false, showSwitchAccount: false };
    }
  }
  return {
    message: err instanceof Error ? err.message : "Could not load invite",
    terminal: false,
    showSwitchAccount: false,
  };
}

export function previewStatusMessage(status: PreviewInvitationResponse["status"]): string | null {
  switch (status) {
    case "pending":
      return null;
    case "used":
      return "This invite was already used";
    case "expired":
    case "revoked":
    case "unknown":
      return INVALID_INVITE;
  }
}

/** Whether `email` can be the address behind the server's masked hint (`g***@example.com`). */
function matchesHint(email: string, emailHint: string): boolean {
  const mask = emailHint.indexOf("***@");
  if (mask !== 1) return false;
  const lower = email.toLowerCase();
  return lower.startsWith(emailHint.slice(0, mask).toLowerCase()) && lower.endsWith(emailHint.slice(mask + 3).toLowerCase());
}

export interface InvitedAccount {
  emailHint: string | null;
  /** The account the sign-in round trip just added (`?added=`), when known. */
  lastAddedIndex: number | null;
}

/** The invited address first, else the account just added (the highest index), else 0. */
export function defaultAccountIndex(
  accounts: readonly DeviceAccount[],
  invite: InvitedAccount = { emailHint: null, lastAddedIndex: null },
): number {
  const { emailHint, lastAddedIndex } = invite;
  const added = accounts.find((account) => account.index === lastAddedIndex)?.index;
  const matches = emailHint === null ? [] : accounts.filter((account) => matchesHint(account.email, emailHint));
  const preferred = matches.find((account) => account.index === added) ?? matches.at(-1);
  if (preferred !== undefined) return preferred.index;
  return added ?? Math.max(0, ...accounts.map((account) => account.index));
}

function addedIndex(): number | null {
  const added = new URLSearchParams(window.location.search).get("added");
  return added !== null && /^\d+$/.test(added) ? Number(added) : null;
}

/** The account to act as until the user picks one. */
export function invitedAccount(
  accounts: readonly DeviceAccount[],
  emailHint: string | null,
): DeviceAccount | undefined {
  const index = defaultAccountIndex(accounts, { emailHint, lastAddedIndex: addedIndex() });
  return accounts.find((account) => account.index === index) ?? accounts[0];
}

/** Previews as the default account; the invite's hint is only known afterwards, so this may preview twice. */
export async function previewAsInvited(
  accounts: readonly DeviceAccount[],
  preview: (account: DeviceAccount) => Promise<PreviewInvitationResponse | null>,
): Promise<void> {
  const initial = invitedAccount(accounts, null);
  if (initial === undefined) return;
  const first = await preview(initial);
  const invited = invitedAccount(accounts, first?.emailHint ?? null);
  if (first !== null && invited !== undefined && invited.index !== initial.index) await preview(invited);
}
