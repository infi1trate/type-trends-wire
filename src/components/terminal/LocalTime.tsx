import { useHydrated } from "@tanstack/react-router";
import { clockText, utcClock, zoneText, type ClockForm } from "@/lib/localtime";

/** A clock time: UTC text on the server and first render (no hydration mismatch), then the reader's own time. */
export function LocalTime({ iso, form = "time", className }: { iso: string; form?: ClockForm; className?: string }) {
  const hydrated = useHydrated();
  return <time dateTime={iso} title={`${utcClock(iso, "day-time")} UTC`} className={className}>{hydrated ? clockText(iso, form) : utcClock(iso, form)}</time>;
}

/** The zone, said once per panel: `TIMES IN EST` (`TIMES IN UTC` before hydration). */
export function TimesIn() {
  const hydrated = useHydrated();
  return <span data-times-in="">TIMES IN {hydrated ? zoneText() : "UTC"}</span>;
}
