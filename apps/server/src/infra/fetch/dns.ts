import dns from "node:dns";
import { FetchError } from "./port.ts";

// Host name → addresses for the safe fetch. A Resolver (c-ares, its own timeout and retries) rather than
// `dns.lookup`, which runs on the libuv thread pool and cannot be cancelled; and every lookup is raced against the
// request's deadline, so a slow name server cannot hold a request past its timeout.

export type ResolveHost = (host: string) => Promise<string[]>;

const PER_TRY_TIMEOUT_MS = 3_000;
const TRIES = 2;

/** A and AAAA records of `host`; fails only when neither family answers. */
export function createDnsResolve(): ResolveHost {
  const resolver = new dns.promises.Resolver({ timeout: PER_TRY_TIMEOUT_MS, tries: TRIES });
  return async (host) => {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    if (v4.status === "rejected" && v6.status === "rejected") throw v4.reason;
    return [...(v4.status === "fulfilled" ? v4.value : []), ...(v6.status === "fulfilled" ? v6.value : [])];
  };
}

/** `resolve(host)`, or FETCH_TIMEOUT once `ms` have passed. */
export async function resolveWithin(resolve: ResolveHost, host: string, ms: number): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FetchError("FETCH_TIMEOUT", "DNS lookup timed out")), Math.max(0, ms));
  });
  try {
    return await Promise.race([resolve(host), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
