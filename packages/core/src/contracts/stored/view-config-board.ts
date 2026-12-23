import { z } from "zod";
import { PropertyId } from "../ids.ts";

// Board card options of a view config (all optional, additive): the strict writer enums and their tolerant
// readers. Absent means: no preview, medium cards, uncoloured columns.

export const CardPreviewType = z.enum(["none", "page_content", "page_cover", "property"]);
export const CardSize = z.enum(["small", "medium", "large"]);
export const CardPreview = z
  .object({ type: CardPreviewType, propertyId: PropertyId.optional() })
  .meta({ id: "CardPreview", description: "What a board card shows above its title; `propertyId` only with type `property`" });
export type CardPreview = z.infer<typeof CardPreview>;

export type BoardMembers = { cardPreview?: CardPreview; cardSize?: z.infer<typeof CardSize>; colorColumns?: boolean };

const CardPreviewRead = z.looseObject({ type: CardPreviewType, propertyId: PropertyId.optional().catch(undefined) });

/** Present but unreadable members read as their default; `restoreMembers` still saves what was stored. */
export function readBoardMembers(doc: Record<string, unknown>): BoardMembers {
  const members: BoardMembers = {};
  if (doc["cardPreview"] !== undefined) members.cardPreview = CardPreviewRead.catch({ type: "none" }).parse(doc["cardPreview"]);
  if (doc["cardSize"] !== undefined) members.cardSize = CardSize.catch("medium").parse(doc["cardSize"]);
  if (doc["colorColumns"] !== undefined) members.colorColumns = z.boolean().catch(false).parse(doc["colorColumns"]);
  return members;
}
