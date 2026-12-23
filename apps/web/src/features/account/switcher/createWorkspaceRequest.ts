// Lets a screen outside the account switcher ask for its "Create workspace" dialog.
const listeners = new Set<() => void>();

export function requestCreateWorkspace(): void {
  for (const listener of listeners) listener();
}

export function onCreateWorkspaceRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
