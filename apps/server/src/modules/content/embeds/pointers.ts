import { CollectionId, DocBlock, ViewId } from "@tn/core/contracts";

export type EmbedPointer = {
  collectionId: CollectionId;
  viewId: ViewId;
};

export type BlockRowLike = {
  id: unknown;
  type: string;
  props: unknown;
};

/**
 * Extracts unique `{ collectionId, viewId }` pointers from `blocks` rows,
 * validating each `databaseView` block with the `DocBlock` contract and skipping invalid ones.
 */
export function extractPointers(blockRows: readonly BlockRowLike[]): EmbedPointer[] {
  const seen = new Set<string>();
  const pointers: EmbedPointer[] = [];

  for (const row of blockRows) {
    if (row.type !== "databaseView") continue;
    const parsed = DocBlock.safeParse({
      id: row.id,
      type: row.type,
      props: row.props,
      children: [],
    });
    if (!parsed.success || parsed.data.type !== "databaseView") continue;

    const collectionId = CollectionId.parse(parsed.data.props.databaseId);
    const viewId = ViewId.parse(parsed.data.props.viewId);
    const key = `${collectionId}:${viewId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pointers.push({ collectionId, viewId });
  }

  return pointers;
}
