import type { UserId } from "@tn/core/contracts";

export interface EditorTracker {
  readonly kind: "editor-tracker";
  noteChange(docName: string, userId: UserId): void;
  drain(docName: string): UserId[];
}

/** Transient in-memory tracker of which users modified each open document since the last store. */
export function createEditorTracker(): EditorTracker {
  const byDoc = new Map<string, Set<UserId>>();

  return {
    kind: "editor-tracker",
    noteChange(docName: string, userId: UserId): void {
      let set = byDoc.get(docName);
      if (set === undefined) {
        set = new Set<UserId>();
        byDoc.set(docName, set);
      }
      set.add(userId);
    },
    drain(docName: string): UserId[] {
      const set = byDoc.get(docName);
      if (set === undefined) return [];
      byDoc.delete(docName);
      return [...set];
    },
  };
}
