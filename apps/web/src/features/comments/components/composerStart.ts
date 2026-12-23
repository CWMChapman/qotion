import type { CommentSpan } from "@tn/core/contracts";

export interface ComposerStart {
  /** Stored text to edit. */
  spans?: readonly CommentSpan[];
  /** Unsent text is kept under this key and restored on the next mount. */
  draftKey?: string;
  /** Focus on mount, caret at the end. */
  autoFocus?: boolean;
  /** One row until focused or filled (replies). */
  compact?: boolean;
  /** Docked at the bottom of the phone's sheet: the send button is an icon that is always there. */
  docked?: boolean;
}
