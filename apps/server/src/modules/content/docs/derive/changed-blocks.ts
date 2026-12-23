import { and, eq } from "drizzle-orm";
import type { PageId, WorkspaceId } from "@tn/core/contracts";
import type { WriteTx } from "../../../../db/tx.ts";
import { blocks as blocksTable } from "../tables.ts";

/** Key-order independent JSON text, so jsonb round trips compare equal. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const blockSignature = (row: { type: string; props: unknown; content: unknown }): string =>
  stableJson([row.type, row.props, row.content]);

/** Loads the currently stored blocks as `id -> signature`; call before the derived rows are replaced. */
export async function loadBlockSignatures(
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; pageId: PageId },
): Promise<Map<string, string>> {
  const rows = await tx.orm
    .select({ id: blocksTable.id, type: blocksTable.type, props: blocksTable.props, content: blocksTable.content })
    .from(blocksTable)
    .where(and(eq(blocksTable.workspaceId, opts.workspaceId), eq(blocksTable.pageId, opts.pageId)));
  return new Map(rows.map((r) => [r.id, blockSignature(r)]));
}

/** Ids of blocks that are new or whose type, props or content differ from `previous`. */
export function changedBlockIds(
  previous: ReadonlyMap<string, string>,
  next: readonly { id: string; type: string; props: unknown; content: unknown }[],
): Set<string> {
  const changed = new Set<string>();
  for (const row of next) {
    if (previous.get(row.id) !== blockSignature(row)) changed.add(row.id);
  }
  return changed;
}
