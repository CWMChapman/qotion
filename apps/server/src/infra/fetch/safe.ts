import type { ClientRequest, IncomingHttpHeaders, IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, isIPv6 } from "node:net";
import { createDnsResolve, type ResolveHost, resolveWithin } from "./dns.ts";
import { isBlockedAddress } from "./ip-ranges.ts";
import { FetchError, type Fetch, type FetchRequest, type FetchResponse } from "./port.ts";

export type { ResolveHost };
export type HttpsTransport = (
  options: https.RequestOptions,
  callback: (res: IncomingMessage) => void,
) => ClientRequest;

export interface SafeFetchOptions {
  resolve?: ResolveHost;
  transport?: HttpsTransport;
  userAgent: string;
}

interface PinnedAddress {
  ip: string;
  family: 4 | 6;
}

function stripBrackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function validateHttpsUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new FetchError("FETCH_BLOCKED", "Invalid URL");
  }
  if (url.protocol !== "https:") {
    throw new FetchError("FETCH_BLOCKED", "Only https URLs are allowed");
  }
  if (url.port !== "" && url.port !== "443") {
    throw new FetchError("FETCH_BLOCKED", "Only port 443 is allowed");
  }
  if (url.hostname === "") {
    throw new FetchError("FETCH_BLOCKED", "Missing hostname");
  }
  return url;
}

async function resolveAllowedIp(hostname: string, resolve: ResolveHost, msLeft: number): Promise<PinnedAddress> {
  const host = stripBrackets(hostname);
  if (isIP(host) !== 0) {
    if (isBlockedAddress(host)) {
      throw new FetchError("FETCH_BLOCKED", "Address is in a blocked range");
    }
    return { ip: host, family: isIPv6(host) ? 6 : 4 };
  }

  let addresses: string[];
  try {
    addresses = await resolveWithin(resolve, host, msLeft);
  } catch (err) {
    if (err instanceof FetchError) throw err;
    throw new FetchError("FETCH_FAILED", "DNS lookup failed");
  }

  const first = addresses[0];
  if (first === undefined) {
    throw new FetchError("FETCH_FAILED", "DNS lookup returned no addresses");
  }
  if (addresses.some((addr) => isBlockedAddress(addr))) {
    throw new FetchError("FETCH_BLOCKED", "Resolved address is in a blocked range");
  }
  return { ip: first, family: isIPv6(first) ? 6 : 4 };
}

function createPinnedLookup(pinned: PinnedAddress): NonNullable<https.RequestOptions["lookup"]> {
  return (_host, options, callback) => {
    if (typeof options === "object" && options !== null && options.all === true) {
      callback(null, [{ address: pinned.ip, family: pinned.family }]);
      return;
    }
    callback(null, pinned.ip, pinned.family);
  };
}

function normalizeHeaders(raw: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    out[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function toUint8Array(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (typeof chunk === "string") return Buffer.from(chunk);
  return new Uint8Array(0);
}

function concatChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

interface ExecuteParams {
  url: URL;
  req: FetchRequest;
  pinned: PinnedAddress;
  userAgent: string;
  transport: HttpsTransport;
}

interface ResponseHandlerParams {
  res: IncomingMessage;
  maxBytes: number;
  /** A 3xx with a Location resolves (empty body) so the caller can check and follow it. */
  followRedirect: boolean;
  signal: AbortSignal;
  destroyReq: () => void;
  fail: (err: FetchError) => void;
  succeed: (response: FetchResponse) => void;
}

function attachResponseHandlers(params: ResponseHandlerParams): void {
  const { res, maxBytes, signal, destroyReq, fail, succeed } = params;
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400) {
    res.destroy();
    destroyReq();
    const location = res.headers.location;
    if (params.followRedirect && typeof location === "string" && location !== "") {
      succeed({ status, headers: normalizeHeaders(res.headers), body: new Uint8Array(0) });
      return;
    }
    fail(new FetchError("FETCH_REDIRECT", `Redirect not followed (${status})`));
    return;
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  res.on("data", (rawChunk: unknown) => {
    const chunk = toUint8Array(rawChunk);
    totalBytes += chunk.byteLength;
    if (totalBytes > maxBytes) {
      res.destroy();
      destroyReq();
      fail(new FetchError("FETCH_TOO_LARGE", `Response exceeded ${maxBytes} bytes`));
      return;
    }
    chunks.push(chunk);
  });

  res.on("end", () => {
    succeed({
      status,
      headers: normalizeHeaders(res.headers),
      body: concatChunks(chunks, totalBytes),
    });
  });

  res.on("error", (err: Error) => {
    const code = signal.aborted ? "FETCH_TIMEOUT" : "FETCH_FAILED";
    fail(new FetchError(code, signal.aborted ? "Request timed out" : err.message));
  });
}

function executeRequest(params: ExecuteParams): Promise<FetchResponse> {
  const { url, req, pinned, userAgent, transport } = params;
  const controller = new AbortController();
  const signal = controller.signal;
  const servername = stripBrackets(url.hostname);

  const options: https.RequestOptions = {
    hostname: servername,
    port: 443,
    path: `${url.pathname}${url.search}`,
    method: req.method,
    headers: { ...req.headers, "user-agent": userAgent },
    servername,
    lookup: createPinnedLookup(pinned),
    signal,
  };

  return new Promise<FetchResponse>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => controller.abort(), req.timeoutMs);
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const fail = (err: FetchError) => settle(() => reject(err));
    const succeed = (response: FetchResponse) => settle(() => resolve(response));

    const clientReq = transport(options, (res) => {
      attachResponseHandlers({
        res,
        maxBytes: req.maxBytes,
        followRedirect: (req.maxRedirects ?? 0) > 0,
        signal,
        destroyReq: () => clientReq.destroy(),
        fail,
        succeed,
      });
    });

    const onAbort = () => {
      clientReq.destroy();
      fail(new FetchError("FETCH_TIMEOUT", "Request timed out"));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    clientReq.on("error", (err: Error) => {
      const code = signal.aborted ? "FETCH_TIMEOUT" : "FETCH_FAILED";
      fail(new FetchError(code, signal.aborted ? "Request timed out" : err.message));
    });

    if (req.body !== undefined) clientReq.write(req.body);
    clientReq.end();
  });
}

/** Creates an SSRF-safe HTTPS-only Fetch port implementation. */
export function createSafeFetch(options: SafeFetchOptions): Fetch {
  const resolve = options.resolve ?? createDnsResolve();
  const transport = options.transport ?? https.request;

  const once = async (req: FetchRequest): Promise<FetchResponse> => {
    const url = validateHttpsUrl(req.url);
    // One deadline for the name lookup and the request.
    const deadline = performance.now() + req.timeoutMs;
    const pinned = await resolveAllowedIp(url.hostname, resolve, req.timeoutMs);
    const msLeft = Math.floor(deadline - performance.now());
    if (msLeft <= 0) throw new FetchError("FETCH_TIMEOUT", "Request timed out");
    return executeRequest({ url, req: { ...req, timeoutMs: msLeft }, pinned, userAgent: options.userAgent, transport });
  };
  return {
    request: (req) => ((req.maxRedirects ?? 0) > 0 ? followRedirects(once, req) : once(req)),
  };
}

const isRedirect = (status: number): boolean => status >= 300 && status < 400;

/** The hop after a redirect: GET only, headers kept only on the same origin, the time left shared by every hop. */
function nextHop(prev: FetchRequest, location: string, msLeft: number): FetchRequest {
  let next: URL;
  try {
    next = new URL(location, prev.url);
  } catch {
    throw new FetchError("FETCH_BLOCKED", "Invalid redirect location");
  }
  const sameOrigin = next.origin === new URL(prev.url).origin;
  const { headers, ...rest } = prev;
  return { ...rest, ...(sameOrigin && headers !== undefined ? { headers } : {}), url: next.href, timeoutMs: msLeft };
}

/** Follows up to `maxRedirects` redirects; each hop goes through `once`, so it is validated and pinned again. */
async function followRedirects(once: (req: FetchRequest) => Promise<FetchResponse>, first: FetchRequest): Promise<FetchResponse> {
  if (first.method !== "GET") throw new FetchError("FETCH_REDIRECT", "Redirects are followed for GET only");
  const deadline = performance.now() + first.timeoutMs;
  let req = first;
  for (let hop = 0; ; hop += 1) {
    const res = await once(req);
    if (!isRedirect(res.status)) return res;
    if (hop >= (first.maxRedirects ?? 0)) throw new FetchError("FETCH_REDIRECT", "Too many redirects");
    const msLeft = Math.floor(deadline - performance.now());
    if (msLeft <= 0) throw new FetchError("FETCH_TIMEOUT", "Request timed out");
    req = nextHop(req, res.headers["location"] ?? "", msLeft);
  }
}
