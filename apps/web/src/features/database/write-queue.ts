// One queue per view id / property id. It keeps only the latest desired document, has at most one
// request in flight, and sends the next document with the version the previous response returned, so a user's
// own rapid edits never meet a 409. A scope change calls `cancel()`: nothing queued is ever sent afterwards.

/** Why a waiter was released without its write committing. */
export class WriteCancelled extends Error {
  constructor() {
    super("write cancelled");
    this.name = "WriteCancelled";
  }
}

export interface WriteQueueOptions<D> {
  /** Sends one document. `chained` is the version returned by the previous send, undefined for the first one. Resolves to the new version. */
  send(doc: D, chained: number | undefined): Promise<number>;
  debounceMs: number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

export type HideSend<D> = (doc: D, chained: number | undefined, overtaking: boolean) => Promise<number>;

export interface WriteQueue<D> {
  /** Replaces the desired document. The promise settles once everything up to this document is committed, or fails. */
  write(doc: D, opts?: { debounceMs?: number }): Promise<void>;
  /** Sends the pending document now; settles like `write`. Resolves at once when the queue is idle. */
  flush(): Promise<void>;
  /**
   * The page is being hidden or unloaded: nothing may wait for a timer. `send` must outlive the document.
   * On unload a request already in flight would be cut off, so the latest document is sent again, `overtaking`
   * it: the sender must then skip the version check, as the in-flight version is unknown.
   */
  hide(unloading: boolean, send: HideSend<D>): void;
  /** Drops the pending document and the timer, ignores an in-flight result, and rejects waiters with WriteCancelled. */
  cancel(): void;
}

interface Waiter {
  resolve(): void;
  reject(error: unknown): void;
}

class Queue<D> implements WriteQueue<D> {
  private pending: { doc: D } | undefined;
  private inFlight = false;
  /** `keepalive`: sent by `hide`, so it survives an unload by itself. */
  private sending: { doc: D; keepalive: boolean } | undefined;
  private chained: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiters: Waiter[] = [];
  private epoch = 0;

  private readonly options: WriteQueueOptions<D>;

  constructor(options: WriteQueueOptions<D>) {
    this.options = options;
  }

  write(doc: D, opts?: { debounceMs?: number }): Promise<void> {
    this.pending = { doc };
    const done = this.wait();
    this.arm(opts?.debounceMs ?? this.options.debounceMs);
    return done;
  }

  flush(): Promise<void> {
    if (this.pending === undefined && !this.inFlight) return Promise.resolve();
    const done = this.wait();
    this.stopTimer();
    void this.pump();
    return done;
  }

  hide(unloading: boolean, send: HideSend<D>): void {
    const latest = this.pending ?? (unloading && this.inFlight && this.sending?.keepalive === false ? this.sending : undefined);
    // With no timer, a document queued behind the in-flight one goes as soon as that one returns.
    this.stopTimer();
    if (latest === undefined || (this.inFlight && !unloading)) return;
    const overtaking = this.inFlight;
    if (overtaking) {
      this.epoch += 1;
      this.inFlight = false;
    }
    this.pending = latest;
    void this.pump((doc, chained) => send(doc, chained, overtaking), true);
  }

  cancel(): void {
    this.epoch += 1;
    this.stopTimer();
    this.pending = undefined;
    this.inFlight = false;
    this.chained = undefined;
    this.release({ reason: new WriteCancelled() });
  }

  private wait(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  private release(error?: { reason: unknown }): void {
    const released = this.waiters;
    this.waiters = [];
    for (const w of released) {
      if (error === undefined) w.resolve();
      else w.reject(error.reason);
    }
  }

  private stopTimer(): void {
    if (this.timer !== undefined) (this.options.clearTimer ?? ((h) => clearTimeout(h)))(this.timer);
    this.timer = undefined;
  }

  private arm(debounceMs: number): void {
    this.stopTimer();
    if (debounceMs <= 0) {
      void this.pump();
      return;
    }
    const set = this.options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.timer = set(() => {
      this.timer = undefined;
      void this.pump();
    }, debounceMs);
  }

  private async pump(send: WriteQueueOptions<D>["send"] = (doc, chained) => this.options.send(doc, chained), keepalive = false): Promise<void> {
    if (this.inFlight || this.pending === undefined) return;
    const { doc } = this.pending;
    this.sending = { doc, keepalive };
    this.pending = undefined;
    this.inFlight = true;
    const mine = this.epoch;
    try {
      const version = await send(doc, this.chained);
      if (mine === this.epoch) await this.sent(version);
    } catch (error) {
      if (mine === this.epoch) this.failed(error);
    }
  }

  private async sent(version: number): Promise<void> {
    this.chained = version;
    this.inFlight = false;
    if (this.pending === undefined) this.release();
    else if (this.timer === undefined) await this.pump();
  }

  private failed(error: unknown): void {
    this.inFlight = false;
    this.pending = undefined;
    this.chained = undefined;
    this.stopTimer();
    this.release({ reason: error });
  }
}

export function createWriteQueue<D>(options: WriteQueueOptions<D>): WriteQueue<D> {
  return new Queue(options);
}
