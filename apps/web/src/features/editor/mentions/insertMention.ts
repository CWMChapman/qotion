export interface MentionInsertion {
  type: "mention";
  props: { userId: string };
}

/** The part of the BlockNote editor the @ menu needs. */
export interface MentionInserter {
  insertInlineContent(content: MentionInsertion[]): void;
}

/** Inserts a `mention` inline carrying only the chosen user's id; the name is resolved at render time. */
export function insertMention(editor: MentionInserter, userId: string): void {
  editor.insertInlineContent([{ type: "mention", props: { userId } }]);
}
