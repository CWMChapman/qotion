// Block-level operations on a page body's XML (`blockGroup > blockContainer > content, blockGroup?`).
import { DOC_FRAGMENT, DOC_LIMITS } from "@tn/core/contracts";
import * as Y from "yjs";
import { AppError } from "../../../../errors.ts";
import { MAX_DOC_BYTES } from "../collab/limits.ts";
import { blocksToYDoc } from "../blocks/convert.ts";
import { isBlankGroup } from "../write/blank-group.ts";
import { cloneXmlNodes } from "../write/writer.ts";

type Found = { node: Y.XmlElement; group: Y.XmlElement; depth: number };

const elements = (parent: Y.XmlElement | Y.XmlFragment, name: string): Y.XmlElement[] =>
  parent.toArray().filter((n): n is Y.XmlElement => n instanceof Y.XmlElement && n.nodeName === name);

function rootGroup(doc: Y.Doc): Y.XmlElement | null {
  return elements(doc.getXmlFragment(DOC_FRAGMENT), "blockGroup")[0] ?? null;
}

/** Every block of the doc by id, in document order. */
function indexBlocks(doc: Y.Doc): Map<string, Found> {
  const out = new Map<string, Found>();
  const visit = (group: Y.XmlElement, depth: number): void => {
    for (const node of elements(group, "blockContainer")) {
      const id = node.getAttribute("id");
      if (typeof id === "string") out.set(id, { node, group, depth });
      for (const child of elements(node, "blockGroup")) visit(child, depth + 1);
    }
  };
  const root = rootGroup(doc);
  if (root !== null) visit(root, 1);
  return out;
}

/** The block and all its descendants, with each one's depth relative to the block (itself = 1). */
function subtree(node: Y.XmlElement, depth = 1): Array<{ node: Y.XmlElement; depth: number }> {
  const children = elements(node, "blockGroup").flatMap((group) => elements(group, "blockContainer"));
  return [{ node, depth }, ...children.flatMap((child) => subtree(child, depth + 1))];
}

export type Picked = {
  /** The selected blocks that are not inside another selected one, in document order. */
  roots: Y.XmlElement[];
  rootIds: string[];
  /** Roots and every descendant. */
  allIds: string[];
};

export function pickBlocks(doc: Y.Doc, blockIds: readonly string[]): Picked {
  const index = indexBlocks(doc);
  const wanted = new Set(blockIds);
  if ([...wanted].some((id) => !index.has(id))) throw new AppError("NOT_FOUND", "Block not found");
  const picked: Picked = { roots: [], rootIds: [], allIds: [] };
  const covered = new Set<string>();
  for (const [id, { node }] of index) {
    if (!wanted.has(id) || covered.has(id)) continue;
    const inside = subtree(node);
    if (inside.some((b) => elements(b.node, "databaseView").length > 0)) {
      throw new AppError("VALIDATION_FAILED", "Databases can't be moved this way yet");
    }
    picked.roots.push(node);
    picked.rootIds.push(id);
    for (const block of inside) {
      const innerId = block.node.getAttribute("id");
      if (typeof innerId !== "string") continue;
      covered.add(innerId);
      picked.allIds.push(innerId);
    }
  }
  return picked;
}

function blankBlock(id: string): Y.XmlElement | Y.XmlText {
  const group = blocksToYDoc([{ id, type: "paragraph" }]).getXmlFragment(DOC_FRAGMENT).get(0);
  const [container] = cloneXmlNodes(group instanceof Y.XmlElement ? group.toArray() : []);
  if (container === undefined) throw new Error("blankBlock: no container");
  return container;
}

function assertFits(target: Y.Doc, picked: Picked, depth: number): void {
  const deepest = Math.max(...picked.roots.flatMap((root) => subtree(root, depth).map((b) => b.depth)));
  const scratch = new Y.Doc();
  scratch.getXmlFragment(DOC_FRAGMENT).insert(0, cloneXmlNodes(picked.roots));
  const bytes = Y.encodeStateAsUpdate(target).byteLength + Y.encodeStateAsUpdate(scratch).byteLength;
  if (
    deepest > DOC_LIMITS.maxDepth ||
    indexBlocks(target).size + picked.allIds.length > DOC_LIMITS.maxBlocks ||
    bytes > MAX_DOC_BYTES
  ) {
    throw new AppError("DOC_TOO_LARGE");
  }
}

/** Where the copies go in `group`; a body that is only the blank seed paragraph is replaced. */
function insertionIndex(group: Y.XmlElement, after: Found | undefined, afterBlockId: string | null | undefined): number {
  if (after !== undefined) return group.toArray().indexOf(after.node) + 1;
  if (isBlankGroup(group)) {
    group.delete(0, group.length);
    return 0;
  }
  return afterBlockId === null ? 0 : group.length;
}

/**
 * Copies the picked blocks into `target` after `afterBlockId` (null = start, undefined = end), keeping their ids
 * unless the target already has one. Checks everything before writing. Returns the roots' ids in the target and
 * the old-to-new map of the ids it had to re-mint.
 */
export function insertBlocks(
  target: Y.Doc,
  picked: Picked,
  o: { afterBlockId: string | null | undefined; newId: () => string },
): { rootIds: string[]; renamed: Record<string, string> } {
  const index = indexBlocks(target);
  const after = typeof o.afterBlockId === "string" ? index.get(o.afterBlockId) : undefined;
  if (typeof o.afterBlockId === "string" && after === undefined) throw new AppError("NOT_FOUND", "Block not found");
  assertFits(target, picked, after?.depth ?? 1);

  const copies = cloneXmlNodes(picked.roots);
  const rootIds: string[] = [];
  const renamed: Record<string, string> = {};
  target.transact(() => {
    const fragment = target.getXmlFragment(DOC_FRAGMENT);
    let group = after?.group ?? rootGroup(target);
    if (group === null) {
      group = new Y.XmlElement("blockGroup");
      fragment.insert(0, [group]);
    }
    group.insert(insertionIndex(group, after, o.afterBlockId), copies);
    for (const copy of copies) {
      if (!(copy instanceof Y.XmlElement)) continue;
      for (const { node } of subtree(copy)) {
        const id = node.getAttribute("id");
        if (typeof id !== "string" || !index.has(id)) continue;
        const next = o.newId();
        renamed[id] = next;
        node.setAttribute("id", next);
      }
      const rootId = copy.getAttribute("id");
      if (typeof rootId === "string") rootIds.push(rootId);
    }
  });
  return { rootIds, renamed };
}

/** Deletes the blocks; an emptied child group goes with them and an emptied body keeps one blank paragraph. */
export function removeBlocks(source: Y.Doc, blockIds: readonly string[], newId: () => string): void {
  source.transact(() => {
    for (const id of blockIds) {
      const found = indexBlocks(source).get(id);
      if (found === undefined) continue;
      const { group, node } = found;
      group.delete(group.toArray().indexOf(node), 1);
      if (group.length > 0) continue;
      const parent = group.parent;
      if (parent instanceof Y.XmlElement) parent.delete(parent.toArray().indexOf(group), 1);
      else group.insert(0, [blankBlock(newId())]);
    }
  });
}

/** Whether every id is a block of `doc` (the check that the copy reached storage). */
export function hasBlocks(doc: Y.Doc, blockIds: readonly string[]): boolean {
  const index = indexBlocks(doc);
  return blockIds.every((id) => index.has(id));
}
