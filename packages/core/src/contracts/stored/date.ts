import { z } from "zod";

export const DayKey = z.iso.date().meta({ id: "DayKey", description: "Calendar date YYYY-MM-DD (no zone)" });
export type DayKey = z.infer<typeof DayKey>;

// Writers store the canonical form (always .sss, `Z` only) so stored instants sort lexically. Readers accept
// any fraction length (InstantRead): older or imported data may carry "…00Z".
export const Instant = z.iso
  .datetime({ precision: 3 })
  .meta({ id: "Instant", description: "UTC instant YYYY-MM-DDTHH:MM:SS.sssZ" });
export type Instant = z.infer<typeof Instant>;
const InstantRead = z.iso.datetime();

function isValidZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const DAY_KEY_LENGTH = 10;

function isDayKey(value: string): boolean {
  return value.length === DAY_KEY_LENGTH;
}

// Why Date.parse for instants: "…00Z" and "…00.000Z" are the same instant but do not compare lexically.
function compareSameKind(a: string, b: string): number {
  if (isDayKey(a)) return a < b ? -1 : a > b ? 1 : 0;
  return Date.parse(a) - Date.parse(b);
}

type DateParts = { start: string; end?: string | undefined; zone?: string | undefined };

function checkDateValue(value: DateParts, ctx: z.RefinementCtx): void {
  const startIsDay = isDayKey(value.start);
  if (value.end !== undefined) {
    if (isDayKey(value.end) !== startIsDay) {
      ctx.addIssue({ code: "custom", path: ["end"], message: "end must be the same kind as start" });
    } else if (compareSameKind(value.end, value.start) < 0) {
      ctx.addIssue({ code: "custom", path: ["end"], message: "end must not be before start" });
    }
  }
  if (value.zone !== undefined && startIsDay) {
    ctx.addIssue({ code: "custom", path: ["zone"], message: "zone is only allowed with instants" });
  }
}

export const DateValue = z
  .object({
    start: z.union([DayKey, Instant]),
    end: z.union([DayKey, Instant]).optional(),
    zone: z.string().min(1).max(64).refine(isValidZone, { message: "zone must be an IANA time zone" }).optional(),
  })
  .superRefine(checkDateValue)
  .meta({ id: "DateValue", description: "Date-only or instant value, optional range end and IANA zone" });
export type DateValue = z.infer<typeof DateValue>;

const DateValueRead = z
  .object({
    start: z.union([DayKey, InstantRead]),
    end: z.union([DayKey, InstantRead]).optional(),
    zone: z.string().max(64).optional().transform((zone) => (zone !== undefined && isValidZone(zone) ? zone : undefined)),
  })
  .superRefine(checkDateValue);

function canonicalPoint(value: string): string {
  if (isDayKey(value)) return value;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}

/**
 * Tolerant reader for stored values: any instant precision (returned in canonical `.sss` form, same instant,
 * so the result satisfies strict `DateValue`); an unknown zone is dropped. Null when unreadable.
 */
export function parseDateValue(raw: unknown): DateValue | null {
  const result = DateValueRead.safeParse(raw);
  if (!result.success) return null;
  const { zone, start, end } = result.data;
  const out: DateValue = { start: canonicalPoint(start) };
  if (end !== undefined) out.end = canonicalPoint(end);
  if (zone !== undefined) out.zone = zone;
  return out;
}
