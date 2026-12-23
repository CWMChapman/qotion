import { reportReachable, reportUnreachable } from "../offline/connectivity.ts";
import { gatedGet, probeFailed, probeSucceeded } from "./probeGate.ts";

/** A proxy in front of a server that is down or restarting answers with one of these. */
function isGatewayStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/** A `TypeError`, like a refused `fetch`, so that every caller takes the same "unreachable" path. */
class GatewayError extends TypeError {
  constructor() {
    super("Can't reach the server. Try again.");
  }
}

/**
 * Reports each outcome to the connection indicator, and turns a gateway answer into a failed request. While the
 * server is down, GETs share one probe (`probeGate.ts`).
 */
export function reportingFetch(fetchFn: typeof globalThis.fetch): typeof globalThis.fetch {
  const attempt = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let res: Response;
    try {
      res = await fetchFn(input, init);
    } catch (err) {
      if (err instanceof TypeError) {
        reportUnreachable("http");
        probeFailed();
      }
      throw err;
    }
    if (isGatewayStatus(res.status)) {
      reportUnreachable("http");
      probeFailed();
      throw new GatewayError();
    }
    reportReachable("http");
    probeSucceeded();
    return res;
  };
  return (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method.toUpperCase() !== "GET") return attempt(input, init);
    return gatedGet(
      () => attempt(input, init),
      () => {
        reportUnreachable("http");
        throw new GatewayError();
      },
    );
  };
}
