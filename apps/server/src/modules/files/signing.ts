import { createHmac, timingSafeEqual } from "node:crypto";
import type { FileId } from "@tn/core/contracts";

export const UPLOAD_TOKEN_TTL_MS = 15 * 60_000;

const KEY_LABEL = "tn-files-v1";

export type TokenCheck = "ok" | "expired" | "invalid";

const keyFor = (secret: string): Buffer => createHmac("sha256", secret).update(KEY_LABEL).digest();

const signatureOf = (secret: string, o: { fileId: FileId; size: number; expMs: number }): Buffer =>
  createHmac("sha256", keyFor(secret)).update(`${o.fileId}|${o.size}|${o.expMs}`).digest();

/** `base64url(exp).base64url(HMAC-SHA256(key, fileId|size|exp))`; the key is derived from BETTER_AUTH_SECRET. */
export function signUploadToken(secret: string, o: { fileId: FileId; size: number; now: Date }): { token: string; expiresAt: Date } {
  const expMs = o.now.getTime() + UPLOAD_TOKEN_TTL_MS;
  const exp = Buffer.from(String(expMs)).toString("base64url");
  const sig = signatureOf(secret, { fileId: o.fileId, size: o.size, expMs }).toString("base64url");
  return { token: `${exp}.${sig}`, expiresAt: new Date(expMs) };
}

/** The signature is checked first, so a forged token is never reported as merely expired. */
export function verifyUploadToken(secret: string, o: { token: string; fileId: FileId; size: number; now: Date }): TokenCheck {
  const [expPart, sigPart, ...rest] = o.token.split(".");
  if (expPart === undefined || sigPart === undefined || rest.length > 0) return "invalid";
  const expMs = Number(Buffer.from(expPart, "base64url").toString());
  if (!Number.isSafeInteger(expMs)) return "invalid";
  const given = Buffer.from(sigPart, "base64url");
  const expected = signatureOf(secret, { fileId: o.fileId, size: o.size, expMs });
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "invalid";
  return o.now.getTime() > expMs ? "expired" : "ok";
}
