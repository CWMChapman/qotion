import { z } from "zod";
import { PageId, TeamId } from "../../ids.ts";
import { OptionColor } from "../../stored/colors.ts";
import { DayKey } from "../../stored/date.ts";
import { isKnownZone } from "../../stored/notification-prefs.ts";
import { PageCoverRead } from "../../stored/page-cover.ts";
import { ICON_MAX, TITLE_MAX } from "./pages.ts";

// The template gallery: whole pages (with databases) a user can start from. Not to be confused with the
// *database* templates of `templates.ts`, which are rows of one database.

const TEAM_ID = "01950000-0000-7000-8000-000000000020";

const Text = z.string().max(2_000);
const Icon = z.string().max(ICON_MAX);
/** An option colour; one a newer server adds reads as "default". */
const Color = OptionColor.catch("default");

export const PageTemplateId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,63}$/)
  .meta({ description: "Permanent id of a built-in page template", examples: ["habit-tracker"] });
export type PageTemplateId = z.infer<typeof PageTemplateId>;

/** One value as text; `color` marks an option, `checked` a checkbox. */
const Chip = z.object({ text: Text, color: Color.optional(), checked: z.boolean().optional() });
export type PageTemplateChip = z.infer<typeof Chip>;

const Card = z.object({ title: Text, icon: Icon.nullable(), chips: z.array(Chip).max(20) });

export const PageTemplateLayout = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("table"), columns: z.array(Text).max(50), rows: z.array(z.array(Chip).max(50)).max(50), footer: z.array(Text).max(50) }),
    z.object({
      type: z.literal("board"),
      columns: z.array(z.object({ name: Text, color: Color, count: z.number().int().min(0), cards: z.array(Card).max(50) })).max(50),
    }),
    z.object({ type: z.literal("list"), rows: z.array(Card).max(50) }),
    z.object({ type: z.literal("calendar"), today: DayKey, events: z.array(z.object({ date: DayKey, title: Text })).max(200) }),
    z.object({ type: z.literal("unknown") }),
  ])
  .catch({ type: "unknown" })
  .meta({ id: "PageTemplateLayout", description: "The first view of a template's database, as text; `unknown` is a layout this client cannot draw" });
export type PageTemplateLayout = z.infer<typeof PageTemplateLayout>;

export const PageTemplateBlock = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("heading"), level: z.number().int().min(1).max(3), text: Text }),
    z.object({ kind: z.literal("text"), text: Text }),
    z.object({ kind: z.literal("bullet"), text: Text }),
    z.object({ kind: z.literal("numbered"), text: Text }),
    z.object({ kind: z.literal("todo"), text: Text, checked: z.boolean() }),
    z.object({ kind: z.literal("callout"), icon: Icon, color: Color, text: Text }),
    z.object({ kind: z.literal("divider") }),
    z.object({ kind: z.literal("page"), icon: Icon.nullable(), title: Text }),
    z.object({ kind: z.literal("database"), title: Text, icon: Icon.nullable(), views: z.array(Text).max(20), layout: PageTemplateLayout }),
    z.object({ kind: z.literal("unknown") }),
  ])
  .catch({ kind: "unknown" })
  .meta({ id: "PageTemplateBlock", description: "One block of a template's preview; `unknown` is a kind this client cannot draw" });
export type PageTemplateBlock = z.infer<typeof PageTemplateBlock>;

const TEMPLATE_EXAMPLE = {
  id: "habit-tracker",
  version: 1,
  title: "Habit tracker",
  description: "One row a day, one checkbox per habit.",
  category: "Personal",
  icon: "🌱",
  cover: { v: 1 as const, kind: "gallery" as const, id: "meadow" },
  preview: [{ kind: "text" as const, text: "Tick what you did today." }],
};

export const PageTemplate = z
  .object({
    id: PageTemplateId,
    version: z.number().int().min(1).meta({ description: "Raised when the built-in changes; pages already made from it stay as they are" }),
    title: z.string().max(TITLE_MAX),
    description: Text,
    category: Text,
    icon: Icon,
    cover: PageCoverRead,
    preview: z.array(PageTemplateBlock).max(200),
  })
  .meta({ id: "PageTemplate", description: "A page template of the gallery with its preview", examples: [TEMPLATE_EXAMPLE] });
export type PageTemplate = z.infer<typeof PageTemplate>;

const Zone = z.string().max(64).refine(isKnownZone, { message: "Unknown IANA time zone" });

export const ListPageTemplatesQuery = z
  .object({ zone: Zone.optional().meta({ description: "IANA time zone of the reader, for the sample dates (default UTC)" }) })
  .meta({ description: "Gallery options", examples: [{ zone: "Europe/Lisbon" }] });
export type ListPageTemplatesQuery = z.infer<typeof ListPageTemplatesQuery>;

export const ListPageTemplatesResponse = z
  .object({ templates: z.array(PageTemplate) })
  .meta({ id: "ListPageTemplatesResponse", description: "The page templates in gallery order", examples: [{ templates: [TEMPLATE_EXAMPLE] }] });
export type ListPageTemplatesResponse = z.infer<typeof ListPageTemplatesResponse>;

export const ApplyPageTemplateBody = z
  .strictObject({
    teamId: TeamId,
    parentPageId: PageId.nullable(),
    afterId: PageId.nullable(),
    zone: Zone.optional(),
  })
  .meta({
    id: "ApplyPageTemplateBody",
    description: "Where the new page goes (as for a new page) and the user's IANA time zone, which decides what today is",
    examples: [{ teamId: TEAM_ID, parentPageId: null, afterId: null, zone: "Europe/Lisbon" }],
  });
export type ApplyPageTemplateBody = z.infer<typeof ApplyPageTemplateBody>;
