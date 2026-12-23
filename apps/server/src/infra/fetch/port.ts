export interface FetchRequest {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** Hard cap on the response body; exceeding it fails with FETCH_TOO_LARGE. */
  maxBytes: number;
  timeoutMs: number;
  /**
   * Redirects to follow (GET only); default 0, where any 3xx fails with FETCH_REDIRECT. Every hop is checked like the
   * first (https, port 443, resolved address outside blocked ranges); one hop too many fails with FETCH_REDIRECT.
   */
  maxRedirects?: number;
}

export interface FetchResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

/** Outbound HTTP port. Implementations decide what is reachable (the `safe` one blocks private ranges). */
export interface Fetch {
  request(req: FetchRequest): Promise<FetchResponse>;
}

/** Server-internal failure codes. They are not part of the REST contract and never reach the wire. */
export const FETCH_ERROR_CODES = [
  "FETCH_BLOCKED",
  "FETCH_REDIRECT",
  "FETCH_TOO_LARGE",
  "FETCH_TIMEOUT",
  "FETCH_FAILED",
] as const;
export type FetchErrorCode = (typeof FETCH_ERROR_CODES)[number];

export class FetchError extends Error {
  readonly code: FetchErrorCode;
  constructor(code: FetchErrorCode, message?: string) {
    super(message ?? code);
    this.name = "FetchError";
    this.code = code;
  }
}
