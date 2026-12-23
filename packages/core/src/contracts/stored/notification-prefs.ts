import { z } from "zod";

const ZONE_MAX = 64;

// `Intl.supportedValuesOf` is an ES2022 library function, not a DOM/Node global, so core may use it.
const ZONES: ReadonlySet<string> = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);

// Browsers and Node disagree on canonical names (Chrome reports "Asia/Calcutta", Firefox "Asia/Kolkata"), so a
// `Area/City` alias that the Intl runtime itself accepts is valid too. Offsets and legacy names ("+05:30", "EST5EDT") are not.
const AREA_CITY = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/;

export function isKnownZone(zone: string): boolean {
  if (ZONES.has(zone)) return true;
  if (!AREA_CITY.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const Level = z.enum(["all", "mentions", "off"]);

export const NotificationPrefs = z
  .object({
    v: z.literal(1),
    muted: z.boolean().default(false),
    push: Level.default("all"),
    email: Level.default("mentions"),
    digest: z.boolean().default(false),
    zone: z
      .string()
      .max(ZONE_MAX)
      .refine(isKnownZone, { message: "Unknown IANA time zone" })
      .default("UTC"),
  })
  .meta({
    id: "NotificationPrefs",
    description: "Per-user, per-workspace notification preferences v1; `zone` is the IANA zone for the daily digest hour",
    examples: [{ v: 1, muted: false, push: "all", email: "mentions", digest: true, zone: "Asia/Kolkata" }],
  });
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

export const DEFAULT_NOTIFICATION_PREFS: Readonly<NotificationPrefs> = Object.freeze<NotificationPrefs>({
  v: 1,
  muted: false,
  push: "all",
  email: "mentions",
  digest: false,
  zone: "UTC",
});

/** Validates stored or incoming prefs; throws when they do not parse (missing fields take their defaults). */
export const parseNotificationPrefs = (raw: unknown): NotificationPrefs => NotificationPrefs.parse(raw);
