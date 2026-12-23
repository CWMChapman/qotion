/**
 * Trailing debounce that keeps every caller's promise: calls made within `ms` of each other share one
 * run, which uses the latest argument, and all of them resolve (or reject) with its result.
 */
export function debounceLatest<A, R>(fn: (arg: A) => Promise<R>, ms: number): (arg: A) => Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: Array<{ resolve: (value: R) => void; reject: (reason: unknown) => void }> = [];
  return (arg) =>
    new Promise<R>((resolve, reject) => {
      waiting.push({ resolve, reject });
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        const batch = waiting;
        waiting = [];
        fn(arg).then(
          (value) => batch.forEach((w) => w.resolve(value)),
          (reason: unknown) => batch.forEach((w) => w.reject(reason)),
        );
      }, ms);
    });
}
