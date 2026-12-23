import { NotificationPrefs } from "@tn/core/contracts";

/** The browser's IANA time zone, or UTC when the server would refuse what the browser reports. */
export function resolveLocalZone(): string {
  try {
    const raw = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const parsed = NotificationPrefs.shape.zone.safeParse(raw);
    return parsed.success ? parsed.data : "UTC";
  } catch {
    return "UTC";
  }
}
