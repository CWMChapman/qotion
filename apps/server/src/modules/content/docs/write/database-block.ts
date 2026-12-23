// The one-block edit that shows a database in a page's body, new or restored: find its block, or put one in.
import { DOC_FRAGMENT } from "@tn/core/contracts";
import * as Y from "yjs";
import { blocksToYDoc } from "../blocks/convert.ts";
import { isBlankGroup } from "./blank-group.ts";

export type DatabaseBlockAt = {
  databaseId: string;
  viewId: string;
  /** The block's previous sibling when it was last seen; null when it was first. Absent: at the end of the body. */
  afterBlockId?: string | null | undefined;
  parentBlockId?: string | null;
};

function elementsIn(parent: Y.XmlElement | Y.XmlFragment): Y.XmlElement[] {
  return parent.toArray().filter((n): n is Y.XmlElement => n instanceof Y.XmlElement);
}

function allElements(parent: Y.XmlElement | Y.XmlFragment): Y.XmlElement[] {
  return elementsIn(parent).flatMap((node) => [node, ...allElements(node)]);
}

export function hasDatabaseBlock(doc: Y.Doc, databaseId: string): boolean {
  return allElements(doc.getXmlFragment(DOC_FRAGMENT)).some(
    (n) => n.nodeName === "databaseView" && n.getAttribute("databaseId") === databaseId,
  );
}

function container(at: DatabaseBlockAt, id: string): Y.XmlElement {
  const source = blocksToYDoc([{ id, type: "databaseView", props: { databaseId: at.databaseId, viewId: at.viewId } }]);
  const found = allElements(source.getXmlFragment(DOC_FRAGMENT)).find((n) => n.nodeName === "blockContainer");
  const copy = found?.clone();
  if (!(copy instanceof Y.XmlElement)) throw new Error("databaseBlock: no container");
  return copy;
}

function rootGroup(doc: Y.Doc): Y.XmlElement {
  const fragment = doc.getXmlFragment(DOC_FRAGMENT);
  const found = elementsIn(fragment).find((n) => n.nodeName === "blockGroup");
  if (found !== undefined) return found;
  const group = new Y.XmlElement("blockGroup");
  fragment.insert(0, [group]);
  return group;
}

/** Where the block goes: after its old neighbour, first under its old parent, else at the end of the body. */
function placeOf(doc: Y.Doc, at: DatabaseBlockAt): { group: Y.XmlElement; index: number } {
  const root = rootGroup(doc);
  const byId = (id: string) =>
    allElements(root).find((n) => n.nodeName === "blockContainer" && n.getAttribute("id") === id);
  const end = { group: root, index: root.length };
  if (at.afterBlockId === undefined) return end;
  if (at.afterBlockId !== null) {
    const after = byId(at.afterBlockId);
    const group = after?.parent;
    return after !== undefined && group instanceof Y.XmlElement ? { group, index: group.toArray().indexOf(after) + 1 } : end;
  }
  if (at.parentBlockId == null) return { group: root, index: 0 };
  const parent = byId(at.parentBlockId);
  if (parent === undefined) return end;
  let group = elementsIn(parent).find((n) => n.nodeName === "blockGroup");
  if (group === undefined) {
    group = new Y.XmlElement("blockGroup");
    parent.insert(parent.length, [group]);
  }
  return { group, index: 0 };
}

/** False, and no edit, when the body already has the database's block. */
export function insertDatabaseBlock(doc: Y.Doc, at: DatabaseBlockAt, newId: () => string): boolean {
  if (hasDatabaseBlock(doc, at.databaseId)) return false;
  const block = container(at, newId());
  doc.transact(() => {
    // As with any first content, the empty line of a new page makes way. A database that goes back keeps its neighbours.
    const root = rootGroup(doc);
    if (at.afterBlockId === undefined && isBlankGroup(root)) root.delete(0, 1);
    const { group, index } = placeOf(doc, at);
    group.insert(index, [block]);
  });
  return true;
}
