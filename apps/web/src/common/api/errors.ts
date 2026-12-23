export interface ApiErrorOptions {
  status: number;
  requestId?: string;
  details?: unknown;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, options: ApiErrorOptions) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = options.status;
    this.requestId = options.requestId;
    this.details = options.details;
  }
}

/** The request never got an answer from the server: a raw `fetch` rejection or its `NETWORK` wrapper. */
export function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof ApiError && err.code === "NETWORK");
}

export function isNavigatorOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
