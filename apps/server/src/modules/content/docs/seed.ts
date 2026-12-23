import { DOC_FRAGMENT } from "@tn/core/contracts";
import * as Y from "yjs";
import { blocksToYDoc } from "./blocks/convert.ts";

// Fixed, so every copy of the seed is the same Yjs struct and merging two of them adds nothing.
const SEED_CLIENT_ID = 1;
const SEED_BLOCK_ID = "seed-block";

let cached: Uint8Array | undefined;

function build(): Uint8Array {
  const source = blocksToYDoc([{ id: SEED_BLOCK_ID, type: "paragraph" }]).getXmlFragment(DOC_FRAGMENT);
  const doc = new Y.Doc();
  doc.clientID = SEED_CLIENT_ID;
  const nodes = source.toArray().flatMap((node) => (node instanceof Y.XmlElement ? [node.clone()] : []));
  doc.getXmlFragment(DOC_FRAGMENT).insert(0, nodes);
  return Y.encodeStateAsUpdate(doc);
}

/**
 * The stored state of a new page: one root block group with one empty paragraph. Without it, two clients opening the
 * empty doc at the same moment each create a root group, and the editor renders only one of them.
 */
export function seedDocState(): Buffer {
  cached ??= build();
  return Buffer.from(cached);
}
