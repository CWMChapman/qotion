// "New page" asked for from inside a page; the App, which decides where it lands, subscribes.
const listeners = new Set<() => void>();

export function requestNewPage(): void {
  for (const listener of listeners) listener();
}

export function onNewPageRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
