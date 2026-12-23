import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { keepOthersText } from "./keepOthersText.ts";

function block(nodeName: string, text: string): Y.XmlElement {
  const container = new Y.XmlElement("blockContainer");
  const content = new Y.XmlElement(nodeName);
  content.insert(0, [new Y.XmlText(text)]);
  container.insert(0, [content]);
  return container;
}

/** A page with one empty group; `mine` is the undoable author, `theirs` a peer. */
function pair() {
  const mine = new Y.Doc();
  const theirs = new Y.Doc();
  mine.getXmlFragment("f").insert(0, [new Y.XmlElement("blockGroup")]);
  const group = (doc: Y.Doc): Y.XmlElement => doc.getXmlFragment("f").get(0) as Y.XmlElement;
  const sync = (): void => {
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine), "peer");
    Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs), "peer");
  };
  const undo = new Y.UndoManager(mine.getXmlFragment("f"));
  keepOthersText(undo);
  sync();
  return { mine: group(mine), theirs: group(theirs), sync, undo };
}

const textOf = (group: Y.XmlElement): string => group.toString().replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("keepOthersText", () => {
  it("wraps a manager's filter once, however often the view is rebuilt", () => {
    const manager = new Y.UndoManager(new Y.Doc().getXmlFragment("f"));
    keepOthersText(manager);
    const wrapped = manager.deleteFilter;
    keepOthersText(manager);
    expect(manager.deleteFilter).toBe(wrapped);
  });

  it.each(["paragraph", "bulletListItem"])("keeps a peer's text in an undone new %s, and drops the author's", (type) => {
    const { mine, theirs, sync, undo } = pair();
    mine.insert(0, [block(type, "hello")]);
    sync();
    const text = (theirs.get(0) as Y.XmlElement).get(0) as Y.XmlElement;
    (text.get(0) as Y.XmlText).insert(5, " from bob");
    sync();
    undo.undo();
    sync();
    expect(textOf(mine)).toBe("| from bob|");
    expect(textOf(theirs)).toBe("| from bob|");
  });

  it("removes the author's block when nobody else wrote in it", () => {
    const { mine, undo } = pair();
    mine.insert(0, [block("heading", "hello")]);
    undo.undo();
    expect(mine.length).toBe(0);
  });
});
