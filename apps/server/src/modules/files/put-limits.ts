import { Transform, type Readable, type TransformCallback } from "node:stream";
import { AppError } from "../../errors.ts";

export const PUT_IDLE_MS = 15_000;
export const PUT_TOTAL_MS = 5 * 60_000;
export const MAX_CONCURRENT_PUTS_PER_USER = 2;

/** Counts in-flight PUTs per user; per instance, and rebuildable (a restart simply starts at zero). */
export type PutGate = {
  /** A release function, or null when the user already has `MAX_CONCURRENT_PUTS_PER_USER` PUTs running. */
  acquire(userId: string): (() => void) | null;
};

export function createPutGate(max: number = MAX_CONCURRENT_PUTS_PER_USER): PutGate {
  const active = new Map<string, number>();
  return {
    acquire(userId) {
      const count = active.get(userId) ?? 0;
      if (count >= max) return null;
      active.set(userId, count + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (active.get(userId) ?? 1) - 1;
        if (left <= 0) active.delete(userId);
        else active.set(userId, left);
      };
    },
  };
}

/**
 * Wraps the request body so a PUT is bounded: it fails with PAYLOAD_TOO_LARGE past the declared size,
 * with VALIDATION_FAILED when it ends short, goes idle for `PUT_IDLE_MS` or runs past `PUT_TOTAL_MS`.
 * Timers start at once, so a client that sends nothing is cut off too.
 */
export function limitedBody(source: Readable, declaredSize: number): Readable {
  let received = 0;
  const idle: { timer: NodeJS.Timeout | undefined } = { timer: undefined };
  const out: Transform = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
      received += chunk.length;
      if (received > declaredSize) return done(new AppError("PAYLOAD_TOO_LARGE"));
      armIdle();
      done(null, chunk);
    },
    flush(done: TransformCallback) {
      done(received === declaredSize ? null : new AppError("VALIDATION_FAILED", "body shorter than declared"));
    },
  });
  const total = setTimeout(() => out.destroy(new AppError("VALIDATION_FAILED", "upload took too long")), PUT_TOTAL_MS);
  function armIdle(): void {
    clearTimeout(idle.timer);
    idle.timer = setTimeout(() => out.destroy(new AppError("VALIDATION_FAILED", "upload went idle")), PUT_IDLE_MS);
  }
  armIdle();
  out.once("close", () => {
    clearTimeout(total);
    clearTimeout(idle.timer);
  });
  source.once("error", (err) => out.destroy(err));
  source.once("aborted", () => out.destroy(new AppError("VALIDATION_FAILED", "client disconnected")));
  return source.pipe(out);
}
