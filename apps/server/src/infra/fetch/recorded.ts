import { FetchError, type Fetch, type FetchRequest, type FetchResponse } from "./port.ts";

export interface RecordedEntry {
  method: "GET" | "POST";
  url: string;
  body?: unknown;
  status: number;
  headers?: Record<string, string>;
  response: unknown;
}

const encoder = new TextEncoder();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Deterministic JSON serialization with sorted object keys so equivalent JSON bodies match. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  if (isPlainRecord(value)) {
    const parts: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v !== undefined) parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`);
    }
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value);
}

function normalizeBody(body: unknown): string | undefined {
  if (body === undefined) return undefined;
  if (typeof body === "string") {
    try {
      return canonicalJson(JSON.parse(body));
    } catch {
      return body;
    }
  }
  return canonicalJson(body);
}

function encodeResponse(response: unknown): Uint8Array {
  const raw = typeof response === "string" ? response : JSON.stringify(response);
  return encoder.encode(raw);
}

function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

/**
 * Fake `Fetch` backed by recorded entries. Matches method + url (+ canonical JSON body) in order
 * (each entry is consumed once, so a 429 followed by a 200 on the same endpoint works naturally).
 */
export function createRecordedFetch(entries: readonly RecordedEntry[]): Fetch {
  const used = entries.map(() => false);

  return {
    async request(req: FetchRequest): Promise<FetchResponse> {
      const reqBody = normalizeBody(req.body);
      const idx = entries.findIndex(
        (entry, i) =>
          !used[i] &&
          entry.method === req.method &&
          entry.url === req.url &&
          normalizeBody(entry.body) === reqBody,
      );
      if (idx === -1) {
        throw new FetchError("FETCH_FAILED", `No recorded response for ${req.method} ${req.url}`);
      }
      const entry = entries[idx];
      if (!entry) {
        throw new FetchError("FETCH_FAILED", `No recorded response for ${req.method} ${req.url}`);
      }
      used[idx] = true;
      const body = encodeResponse(entry.response);
      if (body.byteLength > req.maxBytes) {
        throw new FetchError("FETCH_TOO_LARGE", `Recorded response exceeds ${req.maxBytes} bytes for ${req.url}`);
      }
      return {
        status: entry.status,
        headers: normalizeHeaders(entry.headers),
        body,
      };
    },
  };
}
