const PENDING_INVITE_KEY = "tn:v1:pending-invite";

let memoryToken: string | null = null;
let tokenInMemoryOnly = false;

/**
 * Stashes an invite token in `sessionStorage` so it never travels in `next=` URLs.
 * Falls back to in-memory storage if `sessionStorage` is unavailable or throws.
 * Returns `true` when persisted to `sessionStorage`, `false` when held in memory only.
 */
export function stashToken(token: string): boolean {
  try {
    window.sessionStorage.setItem(PENDING_INVITE_KEY, token);
    memoryToken = null;
    tokenInMemoryOnly = false;
    return true;
  } catch {
    memoryToken = token;
    tokenInMemoryOnly = true;
    return false;
  }
}

/** Reads the stashed invite token from `sessionStorage` or the in-memory fallback. */
export function readToken(): string | null {
  try {
    const stored = window.sessionStorage.getItem(PENDING_INVITE_KEY);
    if (stored !== null && stored.length > 0) {
      return stored;
    }
  } catch {
    // Fall back to in-memory token when sessionStorage is unavailable.
  }
  return memoryToken;
}

/** Returns `true` when the active token is only held in memory because `sessionStorage` failed. */
export function isTokenInMemoryOnly(): boolean {
  return tokenInMemoryOnly && memoryToken !== null;
}

/** Clears the pending invite token from both `sessionStorage` and memory. */
export function clearToken(): void {
  memoryToken = null;
  tokenInMemoryOnly = false;
  try {
    window.sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // Ignore storage errors on cleanup.
  }
}
