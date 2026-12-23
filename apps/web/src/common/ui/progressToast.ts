import { toastStore } from "./toast.ts";

/** A request that settles sooner needs no progress toast, and a refused one then shows only its failure. */
export const PROGRESS_DELAY_MS = 400;

/** Shows `message` if the work is still pending after a moment. Call the result when it settles. */
export function showProgressToast(message: string): () => void {
  let id: number | null = null;
  const timer = setTimeout(() => {
    id = toastStore.show({ message, durationMs: 0 });
  }, PROGRESS_DELAY_MS);
  return () => {
    clearTimeout(timer);
    if (id !== null) toastStore.dismiss(id);
  };
}
