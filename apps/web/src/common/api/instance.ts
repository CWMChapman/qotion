import type { UserId } from "@tn/core/contracts";
import { ApiError as ApiErrorSchema } from "@tn/core/contracts";
import { createAccountDirectory, type AccountDirectory } from "./accounts.ts";
import { createApiClient, type ApiClient } from "./client.ts";
import { loadOfflineAccounts, saveOfflineAccounts } from "../offline/accounts.ts";
import { ApiError } from "./errors.ts";
import { createGateway, type Gateway } from "./gateway.ts";
import { reportingFetch } from "./reportingFetch.ts";

export interface ConfigureApiOptions {
  fetch?: typeof globalThis.fetch;
  onAccountMoved?: (from: number, to: number) => void;
  onAccountLost?: (userId: UserId) => void;
}

export interface ApiInstance {
  client: ApiClient;
  gateway: Gateway;
  accounts: AccountDirectory;
}

let currentApi: ApiInstance | null = null;

async function fetchAccountsJson(
  fetchFn: typeof globalThis.fetch,
  path: string,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(path, { method: "GET", credentials: "same-origin" });
  } catch (err) {
    if (err instanceof TypeError) {
      throw new ApiError("NETWORK", err.message, { status: 0 });
    }
    throw err;
  }
  if (!res.ok) {
    const raw: unknown = await res.json().catch(() => null);
    const parsed = ApiErrorSchema.safeParse(raw);
    if (parsed.success) {
      const { code, message, requestId, details } = parsed.data.error;
      throw new ApiError(code, message, { status: res.status, requestId, details });
    }
    throw new ApiError("HTTP_ERROR", res.statusText || `HTTP ${res.status}`, { status: res.status });
  }
  return res.json();
}

export function configureApi(opts: ConfigureApiOptions = {}): void {
  const fetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const accounts = createAccountDirectory((path) => fetchAccountsJson(reportingFetch(fetchFn), path), {
    load: () => loadOfflineAccounts().map((a) => ({ ...a, email: "", image: null })),
    save: saveOfflineAccounts,
  });
  const client = createApiClient({
    fetch: fetchFn,
    accounts,
    onAccountMoved: opts.onAccountMoved,
    onAccountLost: opts.onAccountLost,
  });
  const gateway = createGateway(client);
  currentApi = { client, gateway, accounts };
}

export function api(): ApiInstance {
  if (currentApi === null) {
    throw new Error("API not configured: call configureApi() first");
  }
  return currentApi;
}
