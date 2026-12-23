import { DOC_FRAGMENT } from "@tn/core/contracts";
import * as Y from "yjs";
import { seedDocState } from "../seed.ts";

const isGroup = (node: unknown): node is Y.XmlElement => node instanceof Y.XmlElement && node.nodeName === "blockGroup";

/**
 * Schema v3: a doc holds one root block group. Docs that two clients seeded at once hold more, and editors render
 * only one of them: the blocks of the extra groups move, in order, to the end of the first, and the extras go.
 * A doc that is still empty gets the seed, so two clients cannot each create its first group later.
 */
export function mergeRootGroups(doc: Y.Doc): void {
  const fragment = doc.getXmlFragment(DOC_FRAGMENT);
  if (fragment.length === 0) {
    Y.applyUpdate(doc, seedDocState());
    return;
  }
  const [first, ...extras] = fragment.toArray().filter(isGroup);
  if (first === undefined || extras.length === 0) return;
  doc.transact(() => {
    // Yjs cannot move a node between parents, so the blocks are copied.
    const blocks = extras
      .flatMap((group) => group.toArray())
      .flatMap((node) => (node instanceof Y.XmlElement ? [node.clone()] : []));
    first.insert(first.length, blocks);
    for (let i = fragment.length - 1; i >= 0; i -= 1) {
      const node: unknown = fragment.get(i);
      if (node !== first && isGroup(node)) fragment.delete(i, 1);
    }
  });
}
