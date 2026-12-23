import { z } from "zod";
import { CollectionId, RowId } from "../../ids.ts";

// The pages a relation value names, as far as the caller may see them, and the search that feeds the relation picker.

export const RELATED_MAX = 5_000;
export const ROW_REFS_LIMIT_MAX = 50;
export const ROW_REFS_LIMIT_DEFAULT = 20;

export const RelatedRef = z
  .object({ id: RowId, collectionId: CollectionId, title: z.string().max(2_000), icon: z.string().max(64).optional() })
  .meta({
    id: "RelatedRef",
    description: "A row named by a relation value (only rows the caller can read, never trashed ones)",
    examples: [{ id: "01950000-0000-7000-8000-000000000031", collectionId: "01950000-0000-7000-8000-000000000050", title: "Write the spec" }],
  });
export type RelatedRef = z.infer<typeof RelatedRef>;

export const RelatedRefs = z.array(RelatedRef).max(RELATED_MAX).meta({ id: "RelatedRefs", description: "The readable, live pages named by relation values", examples: [[]] });

export const RowRefsQuery = z
  .object({
    q: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(ROW_REFS_LIMIT_MAX).default(ROW_REFS_LIMIT_DEFAULT),
  })
  .meta({ id: "RowRefsQuery", description: "Search of a database's rows by title (case-insensitive contains; empty gives the first rows)", examples: [{ q: "spec", limit: 20 }] });
export type RowRefsQuery = z.infer<typeof RowRefsQuery>;

export const RowRefsResponse = z
  .object({ refs: z.array(RelatedRef).max(ROW_REFS_LIMIT_MAX) })
  .meta({
    id: "RowRefsResponse",
    description: "Rows matching a search, in manual order",
    examples: [{ refs: [{ id: "01950000-0000-7000-8000-000000000031", collectionId: "01950000-0000-7000-8000-000000000050", title: "Write the spec" }] }],
  });
export type RowRefsResponse = z.infer<typeof RowRefsResponse>;
