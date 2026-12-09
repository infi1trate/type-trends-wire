// Terminal clock times: the UTC text panels show on the server and the first client render, and the reader's own 24-hour time after hydration.
// Pure over (iso, locale, time zone) so a test can pin any zone; calendar days that are data (snapshots, runs, weeks) never pass through here.
export type ClockForm = "time" | "day-time";

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The UTC text Terminal showed before local times: `08:12` or `9 Dec 08:12`. */
export function utcClock(iso: string, form: ClockForm): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return form === "time" ? t : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${t}`;
}

/** The same time in `timeZone` (undefined = the reader's), 24-hour, in the same shape as `utcClock`. Digits are asked for in Latin
 *  numerals: a locale that writes its own (Arabic, Persian, Bengali) would otherwise parse to NaN here. */
export function clockText(iso: string, form: ClockForm, locale?: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat(locale, { timeZone, numberingSystem: "latn", hourCycle: "h23", hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric" }).formatToParts(d);
  const get = (k: string) => Number(parts.find(p => p.type === k)?.value ?? 0);
  const t = `${pad(get("hour") % 24)}:${pad(get("minute"))}`;
  return form === "time" ? t : `${get("day")} ${MONTHS[get("month") - 1]} ${t}`;
}

/** Short zone name (`EST`, `UTC`, or `GMT+1` where a locale has no abbreviation) for the panel's "TIMES IN …" line. */
export function zoneText(locale?: string, timeZone?: string, at: Date = new Date()): string {
  const z = new Intl.DateTimeFormat(locale ?? "en-US", { timeZone, timeZoneName: "short" }).formatToParts(at).find(p => p.type === "timeZoneName")?.value ?? "UTC";
  return z === "GMT" && (timeZone === "UTC" || timeZone === "Etc/UTC") ? "UTC" : z.toUpperCase();
}
