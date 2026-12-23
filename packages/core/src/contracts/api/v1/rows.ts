import { z } from "zod";
import { CollectionId, PageId, PropertyId, RowId, UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { PageCoverRead } from "../../stored/page-cover.ts";
import { PropertyValue } from "../../stored/property-value.ts";
import { RowRollups } from "../../stored/rollup.ts";
import { RowPreview } from "../../stored/row-preview.ts";
import { IfMatchHeader } from "./properties.ts";
import { RelatedRefs } from "./rows-related.ts";

export const ROWS_LIMIT_MAX = 1_000;
export const ROWS_LIMIT_DEFAULT = 500;
export const ROWS_IDS_MAX = 100;

const COLLECTION_ID = "01950000-0000-7000-8000-000000000050";
const ROW_ID = "01950000-0000-7000-8000-000000000031";
const USER_ID = "01950000-0000-7000-8000-000000000001";
const TITLE_PROPERTY_ID = "01950000-0000-7000-8000-000000000060";
const STATUS_PROPERTY_ID = "01950000-0000-7000-8000-000000000061";
const AT = "2026-12-09T11:00:00.000Z";

export const ROW_EXAMPLE = {
  id: ROW_ID,
  collectionId: COLLECTION_ID,
  title: "Write the spec",
  props: {
    [TITLE_PROPERTY_ID]: [{ text: "Write the spec" }],
    [STATUS_PROPERTY_ID]: "01950000-0000-7000-8000-000000000071",
  },
  position: "a0",
  version: 2,
  createdAt: AT,
  createdBy: USER_ID,
  updatedAt: AT,
  updatedBy: USER_ID,
} as const;

/** Values are validated server-side per property type by `validatePropertyValue`; each is a `PropertyValue | null` (null removes it). */
export const RowProps = z
  .record(PropertyId, z.unknown())
  .meta({
    id: "RowProps",
    description: "Row values keyed by property id; each value is a PropertyValue (null clears it) validated against the property's type",
    examples: [{ [STATUS_PROPERTY_ID]: "01950000-0000-7000-8000-000000000071" }],
  });
export type RowProps = z.infer<typeof RowProps>;

export const Row = z
  .object({
    id: RowId,
    collectionId: CollectionId,
    title: z.string().max(2_000),
    props: z.record(PropertyId, PropertyValue),
    position: z.string().min(1).max(256),
    version: z.number().int().min(0),
    createdAt: Instant,
    createdBy: UserId,
    updatedAt: Instant,
    updatedBy: UserId,
    // Newest property or body edit and its editor (`updatedAt`/`updatedBy` stay the last property write).
    lastEditedAt: Instant.optional(),
    lastEditedBy: UserId.optional(),
    preview: RowPreview.optional(),
    cover: PageCoverRead.optional(),
    // The row page's emoji; absent when it has none.
    icon: z.string().max(64).optional(),
    // Computed for the caller on reads; absent on events.
    rollups: RowRollups.optional(),
  })
  .meta({
    id: "Row",
    description: "A database row (a page): `title` is the read-only plain-text mirror of the title property; `props` never holds formula or other computed values",
    examples: [ROW_EXAMPLE],
  });
export type Row = z.infer<typeof Row>;

const Cursor = z.string().min(1).max(512);
const IdList = z.preprocess(
  (raw) => (typeof raw === "string" ? raw.split(",") : raw),
  z.array(RowId).max(ROWS_IDS_MAX),
);

export const RowsQuery = z
  .object({
    cursor: Cursor.optional(),
    limit: z.coerce.number().int().min(1).max(ROWS_LIMIT_MAX).default(ROWS_LIMIT_DEFAULT),
    ids: IdList.optional(),
    includeTrashed: z.enum(["true", "false"]).optional().meta({ description: "With ids: also return rows that are in Trash" }),
  })
  .meta({
    id: "RowsQuery",
    description: "Rows of a database: opaque cursor, page size (1-1000, default 500) or a subset by ids (at most 100; repeat the key or comma-separate)",
    examples: [{ limit: 500 }],
  });
export type RowsQuery = z.infer<typeof RowsQuery>;

export const RowsPage = z
  .object({ rows: z.array(Row).max(ROWS_LIMIT_MAX), nextCursor: z.string().nullable(), truncated: z.boolean(), related: RelatedRefs.optional() })
  .meta({
    id: "RowsPage",
    description: "One page of rows; `truncated` is true when the database has more rows than the server returns for a view",
    examples: [{ rows: [ROW_EXAMPLE], nextCursor: null, truncated: false }],
  });
export type RowsPage = z.infer<typeof RowsPage>;

export const CreateRowBody = z
  .strictObject({ props: RowProps.optional(), afterRowId: RowId.nullable().optional(), templateId: PageId.optional() })
  .meta({
    id: "CreateRowBody",
    description: "Create a row with optional initial values, after a sibling row (null = first, omitted = last)",
    examples: [{ props: { [STATUS_PROPERTY_ID]: "01950000-0000-7000-8000-000000000071" }, afterRowId: null }],
  });
export type CreateRowBody = z.infer<typeof CreateRowBody>;

export const CreateRowResponse = z
  .object({ row: Row, related: RelatedRefs.optional() })
  .meta({ id: "CreateRowResponse", description: "The created row", examples: [{ row: ROW_EXAMPLE }] });
export type CreateRowResponse = z.infer<typeof CreateRowResponse>;

const RowMove = z.strictObject({ afterRowId: RowId.nullable(), beforeRowId: RowId.nullable() });

export const PatchRowBody = z
  .strictObject({ props: RowProps.optional(), move: RowMove.optional() })
  .refine((body) => body.move !== undefined || Object.keys(body.props ?? {}).length >= 1, {
    path: ["props"],
    message: "props needs at least one property, or give move",
  })
  .meta({
    id: "PatchRowBody",
    description:
      "Field-level patch of row values (a null value clears the property) and/or a move in the manual order: after `afterRowId`, else before `beforeRowId`, else unchanged. Optional If-Match carries the row version the client last saw",
    examples: [
      { props: { [STATUS_PROPERTY_ID]: "01950000-0000-7000-8000-000000000072" } },
      { move: { afterRowId: ROW_ID, beforeRowId: null } },
    ],
  });
export type PatchRowBody = z.infer<typeof PatchRowBody>;

export const PatchRowResponse = z
  .object({ row: Row, version: z.number().int().min(0), overwrote: z.array(PropertyId), related: RelatedRefs.optional() })
  .meta({
    id: "PatchRowResponse",
    description: "The patched row and the properties whose newer value from another editor this patch replaced",
    examples: [{ row: ROW_EXAMPLE, version: 2, overwrote: [] }],
  });
export type PatchRowResponse = z.infer<typeof PatchRowResponse>;

export const IfMatchOptionalHeader = IfMatchHeader.optional().meta({
  id: "IfMatchOptionalHeader",
  description: "Optional version the client last saw, as decimal digits",
  examples: ["2"],
});
export type IfMatchOptionalHeader = z.infer<typeof IfMatchOptionalHeader>;
