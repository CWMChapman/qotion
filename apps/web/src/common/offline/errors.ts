import { isNetworkFailure } from "../api/errors.ts";

/** Client-only codes (never on the wire); the UI maps them to "needs a connection" states. */
export const OFFLINE_NOT_CACHED = "OFFLINE_NOT_CACHED";
export const OFFLINE_UNSUPPORTED = "OFFLINE_UNSUPPORTED";

export type OfflineErrorCode = typeof OFFLINE_NOT_CACHED | typeof OFFLINE_UNSUPPORTED;

/** An OfflineError's message: screens print `error.message`, so it is a sentence and never the code. */
export const OFFLINE_MESSAGES: Record<OfflineErrorCode, string> = {
  [OFFLINE_NOT_CACHED]: "You're offline and this hasn't been saved on this device yet",
  [OFFLINE_UNSUPPORTED]: "You're offline — this needs a connection",
};

/** True for the stored text (code or message) of an OFFLINE_NOT_CACHED failure. */
export function isNotCachedText(text: string | null): boolean {
  return text === OFFLINE_NOT_CACHED || text === OFFLINE_MESSAGES[OFFLINE_NOT_CACHED];
}

export class OfflineError extends Error {
  readonly code: OfflineErrorCode;
  constructor(code: OfflineErrorCode, message?: string) {
    super(message ?? OFFLINE_MESSAGES[code]);
    this.name = "OfflineError";
    this.code = code;
  }
}

export function isOfflineError(error: unknown): error is OfflineError {
  return error instanceof OfflineError;
}

/** The request could not reach the server: refused offline, or the fetch itself failed. */
export function isOfflineFailure(error: unknown): boolean {
  return isOfflineError(error) || isNetworkFailure(error);
}
