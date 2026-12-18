// Which hourly slices of the library an hourly check owes.
//
// The library is cut into 24 slices, one per UTC hour. GitHub fires the hourly schedule a few times a day at best, so a check
// does every slice whose hour began since the last check: the hours after the last check's own hour, up to and including this
// one, twelve at most. A check started by the schedule always does at least the current hour's slice (a repeat costs a couple
// of dozen page fetches). A check started by another job finishing ("nudged") does nothing when no new hour has begun.
//
// Before 18 Dec 2026 the count was (seconds since the last check + 30 min) / 1 h, which could skip a slice: last check 13:55,
// this one 15:05 gave one slice (15), and hour 14's brands waited for another day.
export function slicesOwed({ now, last = 0, nudged = false, max = 12 }) {
  const n = Number(now), l = Number(last);
  if (!Number.isFinite(n) || n <= 0) throw new Error("slices-owed: NOW must be a time in seconds");
  const hourNow = Math.floor(n / 3600);
  // No clock, a clock that is not a number, or one from the future: as if no check had ever run.
  const hourLast = Number.isFinite(l) && l > 0 && l <= n ? Math.floor(l / 3600) : -Infinity;
  let owed = Math.min(max, hourNow - hourLast);
  if (owed < 1) owed = nudged ? 0 : 1;
  const h = ((hourNow % 24) + 24) % 24;
  const slices = [];
  for (let k = owed - 1; k >= 0; k--) slices.push(`${(h - k + 24) % 24}/24`);
  return { owed, slices };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { owed, slices } = slicesOwed({ now: process.env.NOW, last: process.env.LAST || 0, nudged: process.env.NUDGED === "1" });
  console.log(`hourly check${process.env.NUDGED === "1" ? " (started by another job finishing)" : ""}: ${owed} slice(s) owed`);
  console.log(`owed:${owed}`);
  console.log(`slices:${slices.join(" ")}`);
}
