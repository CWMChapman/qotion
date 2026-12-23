import type { BusMessage } from "./port.ts";

/** Postgres NOTIFY rejects payloads of 8000 bytes or more; stay under it. */
export const MAX_BUS_PAYLOAD_BYTES = 7900;

export function encodeBusMessage(msg: BusMessage): string {
  const json = JSON.stringify(msg);
  if (Buffer.byteLength(json, "utf8") > MAX_BUS_PAYLOAD_BYTES) {
    throw new Error(`Bus payload exceeds ${MAX_BUS_PAYLOAD_BYTES} bytes`);
  }
  return json;
}
