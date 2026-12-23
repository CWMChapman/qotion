import { z } from "zod";
import { PageId, ViewId } from "../../ids.ts";
import { ICON_MAX, TITLE_MAX } from "./pages.ts";

const PAGE_ID = "01950000-0000-7000-8000-000000000030";
const VIEW_ID = "01950000-0000-7000-8000-000000000080";
const SUMMARY_EXAMPLE = { id: PAGE_ID, title: "Bug", icon: null, position: "a0" };

export const TemplateSummary = z
  .object({ id: PageId, title: z.string().max(TITLE_MAX), icon: z.string().max(ICON_MAX).nullable(), position: z.string() })
  .meta({ id: "TemplateSummary", description: "A database template as listed in the New menu", examples: [SUMMARY_EXAMPLE] });
export type TemplateSummary = z.infer<typeof TemplateSummary>;

export const ListTemplatesResponse = z
  .object({ templates: z.array(TemplateSummary), defaultTemplateId: PageId.nullable() })
  .meta({
    id: "ListTemplatesResponse",
    description: "The templates of a database (by position) and its default (null = Empty)",
    examples: [{ templates: [SUMMARY_EXAMPLE], defaultTemplateId: PAGE_ID }],
  });
export type ListTemplatesResponse = z.infer<typeof ListTemplatesResponse>;

export const DeleteTemplateResponse = z
  .looseObject({})
  .meta({ id: "DeleteTemplateResponse", description: "A deleted template answers an empty object", examples: [{}] });
export type DeleteTemplateResponse = z.infer<typeof DeleteTemplateResponse>;

export const CreateTemplateBody = z
  .strictObject({ title: z.string().max(TITLE_MAX).optional() })
  .meta({ id: "CreateTemplateBody", description: "Create a template in a database", examples: [{ title: "Bug" }] });
export type CreateTemplateBody = z.infer<typeof CreateTemplateBody>;

export const MoveTemplateBody = z
  .strictObject({ afterTemplateId: PageId.nullable() })
  .meta({ id: "MoveTemplateBody", description: "Move a template after another one (null = first)", examples: [{ afterTemplateId: null }] });
export type MoveTemplateBody = z.infer<typeof MoveTemplateBody>;

export const SetDefaultTemplateBody = z
  .strictObject({ templateId: PageId.nullable(), scope: z.enum(["view", "all"]), viewId: ViewId.optional() })
  .refine((body) => body.scope !== "view" || body.viewId !== undefined, { path: ["viewId"], message: "scope view needs viewId" })
  .meta({
    id: "SetDefaultTemplateBody",
    description: "Set the default template (null = Empty) for one view (`viewId` required) or for all views",
    examples: [{ templateId: PAGE_ID, scope: "view", viewId: VIEW_ID }],
  });
export type SetDefaultTemplateBody = z.infer<typeof SetDefaultTemplateBody>;
