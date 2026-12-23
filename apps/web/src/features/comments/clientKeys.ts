// A posted thread or comment swaps its temporary id for the server's. Lists key on the first id they saw, so the
// swap does not remount the card and close its open menu or editor.
const firstIds = new Map<string, string>();

export function keepClientKey(serverId: string, tempId: string): void {
  firstIds.set(serverId, tempId);
}

export function clientKey(id: string): string {
  return firstIds.get(id) ?? id;
}
