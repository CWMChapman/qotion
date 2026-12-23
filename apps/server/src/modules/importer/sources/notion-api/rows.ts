import { z } from "zod";
import { NotionRow, RichTextSpan, SafeUrl, type NotionValue } from "@tn/core/contracts";

const RawRichTextItem = z.looseObject({
  plain_text: z.string(),
  href: z.string().nullable().optional(),
  annotations: z
    .looseObject({
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      code: z.boolean().optional(),
      strikethrough: z.boolean().optional(),
    })
    .optional(),
});

const RawPropValue = z.looseObject({
  type: z.string(),
  title: z.array(RawRichTextItem).optional(),
  rich_text: z.array(RawRichTextItem).optional(),
  select: z.looseObject({ name: z.string() }).nullable().optional(),
  status: z.looseObject({ name: z.string() }).nullable().optional(),
  url: z.string().nullable().optional(),
  number: z.number().nullable().optional(),
  checkbox: z.boolean().optional(),
  multi_select: z.array(z.looseObject({ name: z.string() })).optional(),
  email: z.string().nullable().optional(),
  phone_number: z.string().nullable().optional(),
  files: z.array(z.unknown()).optional(),
  relation: z.array(z.looseObject({ id: z.string() })).optional(),
  people: z
    .array(z.looseObject({ id: z.string(), name: z.string().nullable().optional(), person: z.looseObject({ email: z.string().optional() }).nullable().optional() }))
    .optional(),
  date: z
    .looseObject({
      start: z.string(),
      end: z.string().nullable().optional(),
      time_zone: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const RawPage = z.looseObject({
  id: z.string(),
  created_time: z.string(),
  last_edited_time: z.string().optional(),
  properties: z.record(z.string(), z.unknown()),
  cover: z.unknown().optional(),
});

export function normalizeNotionId(id: string): string {
  return id.replace(/-/g, "").toLowerCase();
}

export function extractPlainText(raw: unknown): string {
  const parsed = z.array(RawRichTextItem).safeParse(raw);
  if (!parsed.success) return "";
  return parsed.data.map((item) => item.plain_text).join("");
}

function mapRichTextSpans(items: readonly z.infer<typeof RawRichTextItem>[] | undefined): RichTextSpan[] {
  if (!items) return [];
  return items.map((item) => {
    const ann = item.annotations;
    const hrefResult = item.href ? SafeUrl.safeParse(item.href) : undefined;
    return RichTextSpan.parse({
      text: item.plain_text,
      ...(hrefResult?.success ? { href: hrefResult.data } : {}),
      ...(ann?.bold ? { bold: true } : {}),
      ...(ann?.italic ? { italic: true } : {}),
      ...(ann?.code ? { code: true } : {}),
      ...(ann?.strikethrough ? { strike: true } : {}),
    });
  });
}

function mapDateValue(date: z.infer<typeof RawPropValue>["date"]): NotionValue {
  if (!date?.start) return { type: "empty" };
  return {
    type: "date",
    start: date.start,
    end: date.end ?? null,
    isDatetime: date.start.includes("T"),
    timeZone: date.time_zone ?? null,
  };
}

type RawProp = z.infer<typeof RawPropValue>;

const VALUE_MAPPERS: Readonly<Record<string, (prop: RawProp) => NotionValue>> = {
  title: (prop) => ({ type: "rich_text", spans: mapRichTextSpans(prop.title) }),
  rich_text: (prop) => ({ type: "rich_text", spans: mapRichTextSpans(prop.rich_text) }),
  select: (prop) => ({ type: "option", name: prop.select?.name ?? null }),
  status: (prop) => ({ type: "option", name: prop.status?.name ?? null }),
  multi_select: (prop) => ({ type: "options", names: (prop.multi_select ?? []).map((o) => o.name) }),
  email: (prop) => ({ type: "plain", value: prop.email ?? null }),
  phone_number: (prop) => ({ type: "plain", value: prop.phone_number ?? null }),
  url: (prop) => ({ type: "url", value: prop.url ?? null }),
  number: (prop) => ({ type: "number", value: prop.number ?? null }),
  checkbox: (prop) => ({ type: "checkbox", value: Boolean(prop.checkbox) }),
  date: (prop) => mapDateValue(prop.date),
  // The email is there only when the integration may read user information.
  people: (prop) => ({
    type: "people",
    people: (prop.people ?? []).slice(0, 100).map((p) => ({ notionId: p.id, ...(p.name ? { name: p.name } : {}), ...(p.person?.email ? { email: p.person.email } : {}) })),
  }),
  relation: (prop) => ({ type: "relation", notionPageIds: (prop.relation ?? []).slice(0, 100).map((p) => normalizeNotionId(p.id)) }),
  files: (prop) => ({ type: "files", files: (prop.files ?? []).flatMap(mapFileEntry) }),
};

function mapFileEntry(raw: unknown): Array<{ url: string; name: string }> {
  const entry = RawCover.safeParse(raw).data;
  if (entry === undefined) return [];
  const url = entry.type === "external" ? entry.external.url : entry.file.url;
  const name = entry["name"];
  return [{ url, name: typeof name === "string" ? name : "" }];
}

function mapPropValue(raw: unknown): NotionValue | undefined {
  const prop = RawPropValue.parse(raw);
  const mapper = VALUE_MAPPERS[prop.type];
  return mapper ? mapper(prop) : undefined;
}

const RawCover = z.discriminatedUnion("type", [
  z.looseObject({ type: z.literal("external"), external: z.looseObject({ url: z.string().min(1).max(4_096) }) }),
  z.looseObject({ type: z.literal("file"), file: z.looseObject({ url: z.string().min(1).max(4_096) }) }),
]);

/** `page.cover`; a shape we do not know is no cover and never fails the row. */
export function mapCover(raw: unknown): NotionRow["cover"] {
  const cover = RawCover.safeParse(raw).data;
  if (cover === undefined) return undefined;
  return { type: cover.type, url: cover.type === "external" ? cover.external.url : cover.file.url };
}

/** Maps a Notion API page object into `NotionRow`. */
export function mapNotionRow(raw: unknown): NotionRow {
  const page = RawPage.parse(raw);
  const props: Record<string, NotionValue> = {};
  for (const [name, value] of Object.entries(page.properties)) {
    const mapped = mapPropValue(value);
    if (mapped) props[name] = mapped;
  }
  const cover = mapCover(page.cover);
  return NotionRow.parse({
    id: normalizeNotionId(page.id),
    createdTime: page.created_time,
    ...(page.last_edited_time ? { lastEditedTime: page.last_edited_time } : {}),
    props,
    ...(cover === undefined ? {} : { cover }),
  });
}
