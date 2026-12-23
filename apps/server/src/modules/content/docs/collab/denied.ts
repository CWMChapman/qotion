/**
 * Thrown from Hocuspocus hooks to refuse a document. Its message is empty on purpose: Hocuspocus logs any hook
 * error that has a message, and a refusal is a normal outcome, not a fault. `reason` is what the client sees.
 */
export class CollabDenied extends Error {
  readonly reason: string;
  constructor(reason = "permission-denied") {
    super("");
    this.name = "CollabDenied";
    this.reason = reason;
  }
}
