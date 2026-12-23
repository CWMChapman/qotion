import { randomBytes } from "node:crypto";

/** Injected wherever "now" matters, so tests pin it. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export interface IdSource {
  /** Unix milliseconds. */
  nowMs(): number;
  /** `n` random bytes. */
  random(n: number): Uint8Array;
}

const SYSTEM_SOURCE: IdSource = { nowMs: () => Date.now(), random: (n) => randomBytes(n) };
const MAX_COUNTER = 0xfff;

/**
 * RFC 9562 UUIDv7 generator (lowercase). Ids made within one millisecond stay ordered: the 12-bit
 * `rand_a` field is a counter there (RFC 9562 §6.2 method 1); on overflow the timestamp advances.
 */
export function createIdGenerator(source: IdSource = SYSTEM_SOURCE): () => string {
  let lastMs = -1;
  let counter = 0;
  return () => {
    const nowMs = source.nowMs();
    if (nowMs > lastMs) {
      lastMs = nowMs;
      // Start below the top so a burst has room before overflow.
      counter = ((source.random(2)[0] ?? 0) << 3) & 0x7ff;
    } else {
      counter += 1;
      if (counter > MAX_COUNTER) {
        lastMs += 1;
        counter = 0;
      }
    }
    const bytes = new Uint8Array(16);
    bytes.set(source.random(16));
    let ms = lastMs;
    for (let i = 5; i >= 0; i -= 1) {
      bytes[i] = ms % 256;
      ms = Math.floor(ms / 256);
    }
    bytes[6] = 0x70 | (counter >> 8);
    bytes[7] = counter & 0xff;
    bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

/** Row ids: UUIDv7. Session tokens and verification secrets keep Better Auth's generator. */
export const newId: () => string = createIdGenerator();
