// Time helpers shared by server and browser code (no Node imports).
// Merchants enter times in 12-hour format in the store's time zone.

/** Parses "2:30 PM", "2pm", "12:05 am" or "14:30" into 24-hour parts. Returns null if it isn't a valid time. */
export function parseTime12(text: string): { hour: number; minute: number } | null {
  const m = text.trim().toLowerCase().replace(/\./g, "").match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const half = m[3]?.[0];
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else if (hour > 23 || !m[2]) {
    return null; // a bare "7" is ambiguous; 24-hour input needs minutes, e.g. "19:00"
  }
  return { hour, minute };
}

/** "14:30" style parts back to "2:30 PM". */
export const formatTime12 = (hour: number, minute: number) =>
  `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;

/** Minutes the zone is ahead of UTC at the given instant. */
function zoneOffsetMinutes(utcMs: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(utcMs))
      .map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60_000);
}

/** The instant when the wall clock in `timeZone` shows `date` ("2026-11-16") at hour:minute. */
export function zonedTimeToUtc(date: string, hour: number, minute: number, timeZone: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, mo - 1, d, hour, minute);
  let utc = wall - zoneOffsetMinutes(wall, timeZone) * 60_000;
  utc = wall - zoneOffsetMinutes(utc, timeZone) * 60_000; // second pass settles daylight-saving edges
  return new Date(utc);
}

/** Today's date ("2026-11-16") in the given zone. */
export const todayIn = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** "Nov 16, 2026, 2:30 PM" in the given zone (for records, where the year matters). */
export const formatDateTime = (iso: string | Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));

/** "Nov 16, 2:30 PM" in the given zone. */
export const formatWhen = (iso: string | Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
