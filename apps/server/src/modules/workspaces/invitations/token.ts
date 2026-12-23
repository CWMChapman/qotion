import { createHash, createHmac, randomBytes } from "node:crypto";
import type { InvitationId } from "@tn/core/contracts";

/** Pure HMAC-SHA256 invite token; secret is injected and never read from process.env here. */
export function mintInviteToken(secret: string, id: InvitationId, nonce: string): string {
  return createHmac("sha256", secret).update(`${id}.${nonce}`).digest("base64url");
}

export const hashInviteToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

export const newNonce = (): string => randomBytes(32).toString("base64url");

export function inviteLink(appUrl: string, token: string): string {
  const base = appUrl.replace(/\/+$/, "");
  return `${base}/invite/${token}`;
}

export function maskEmail(email: string | null): string | null {
  if (email === null) return null;
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  const first = email[0] ?? "*";
  const domain = email.slice(at + 1);
  return `${first}***@${domain}`;
}
