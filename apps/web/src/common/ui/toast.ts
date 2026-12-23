export interface ToastAction {
  label: string;
  onAction: () => void | Promise<void>;
}

export interface ToastItem {
  id: number;
  message: string;
  action?: ToastAction;
  secondary?: ToastAction;
}

export interface ShowToastInput {
  message: string;
  action?: ToastAction;
  /** A second button, after `action`. */
  secondary?: ToastAction;
  durationMs?: number;
}

const DEFAULT_DURATION_MS = 6000;

export interface ToastStore {
  getState(): readonly ToastItem[];
  subscribe(listener: () => void): () => void;
  show(input: ShowToastInput): number;
  dismiss(id: number): void;
  /** Stops the auto-dismiss countdown (hover, focus); `resume` continues with the time left. */
  pause(id: number): void;
  resume(id: number): void;
  clear(): void;
}

export function createToastStore(): ToastStore {
  let nextId = 1;
  let items: readonly ToastItem[] = [];
  const listeners = new Set<() => void>();
  // `timer` is null while paused.
  const timers = new Map<number, { timer: ReturnType<typeof setTimeout> | null; remainingMs: number; startedAt: number }>();

  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  const dismiss = (id: number): void => {
    const entry = timers.get(id);
    if (entry !== undefined) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      timers.delete(id);
    }
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) return;
    items = next;
    notify();
  };

  const start = (id: number, remainingMs: number): void => {
    timers.set(id, { timer: setTimeout(() => dismiss(id), remainingMs), remainingMs, startedAt: Date.now() });
  };

  const pause = (id: number): void => {
    const entry = timers.get(id);
    if (entry === undefined || entry.timer === null) return;
    clearTimeout(entry.timer);
    const remainingMs = Math.max(0, entry.remainingMs - (Date.now() - entry.startedAt));
    timers.set(id, { ...entry, timer: null, remainingMs });
  };

  const resume = (id: number): void => {
    const entry = timers.get(id);
    if (entry !== undefined && entry.timer === null) start(id, entry.remainingMs);
  };

  const show = ({ message, action, secondary, durationMs = DEFAULT_DURATION_MS }: ShowToastInput): number => {
    const id = nextId++;
    items = [...items, { id, message, ...(action === undefined ? {} : { action }), ...(secondary === undefined ? {} : { secondary }) }];
    notify();
    if (durationMs > 0) start(id, durationMs);
    return id;
  };

  const clear = (): void => {
    for (const { timer } of timers.values()) if (timer !== null) clearTimeout(timer);
    timers.clear();
    if (items.length === 0) return;
    items = [];
    notify();
  };

  return {
    getState: () => items,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show,
    dismiss,
    pause,
    resume,
    clear,
  };
}

export const toastStore = createToastStore();
