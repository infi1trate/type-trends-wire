// 23 Dec 2026 · the Data desk's coverage check asked for a good capture every three days, from when every brand was captured daily.
// The hourly check keeps a capture only when the homepage changed, so a brand that stands still is next stored at Saturday's full
// crawl. Three days flagged about two hundred such brands midweek and closed them after each Saturday; writing them took the daily
// run past a minute, which the crawler reads as a slow database (Tue 22 Dec: an hour of "bad", one failed crawl check).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { COVERAGE_DAYS, coverageFindings } from "./datadesk";
import { CHECKS_WRITE_MS, CHECKS_WRITES_AT_ONCE } from "./datadesk.server";

const now = Date.parse("2026-12-23T12:00:00Z"), ago = (days: number) => new Date(now - days * 864e5).toISOString();
const site = (domain: string, last_good: string | null) => ({ domain, name: domain, sector: "software", last_good });
const captures = (f: { key: string }[]) => f.filter(x => x.key.startsWith("coverage:captures:")).map(x => x.key.slice("coverage:captures:".length));

describe("coverage means the full crawl brought no good capture, not that a brand stood still", () => {
  it("the window is the full crawl's week and a day", () => {
    const flow = readFileSync(".github/workflows/library.yml", "utf8");
    expect(flow).toMatch(/cron: "\d+ \d+ \* \* 6"\s+# Saturdays: full library snapshot/); // one full crawl a week
    expect(flow).toContain("only pages whose server HTML changed");                      // the hourly check keeps changes only
    expect(COVERAGE_DAYS).toBe(8);
  });
  it("a brand last stored by Saturday's crawl is covered all week; one the full crawl missed is not", () => {
    const f = coverageFindings([site("still.example", ago(1)), site("midweek.example", ago(5)), site("friday.example", ago(7.5)), site("missed.example", ago(9)), site("never.example", null)], [], now);
    expect(captures(f)).toEqual(["missed.example", "never.example"]);
    expect(f.find(x => x.key === "coverage:captures:missed.example")?.expected).toBe("a good capture in the last 8 days");
  });
  it("the captures read reaches a day past the window, and the fallback uses the same reach", () => {
    const src = readFileSync("src/lib/newsroom/datadesk.server.ts", "utf8");
    expect(src).toContain("const reach = (dd.COVERAGE_DAYS + 1) * 864e5, since4 = new Date(now - reach).toISOString()");
    expect(src).toContain("Date.parse(s.last_snapshot_at) < now - reach ? s.last_snapshot_at : null");
    expect(src).not.toMatch(/now - 4 \* 864e5/);
  });
  it("findings are written a few at a time and only while the time lasts, never two hundred in a row", () => {
    const src = readFileSync("src/lib/newsroom/datadesk.server.ts", "utf8");
    expect(src).not.toMatch(/for \(const \w+ of r\.(open|close)\.slice\(0, 200\)\)/);
    expect(src).toContain("await bounded(r.open.slice(0, 200), CHECKS_WRITES_AT_ONCE, async f => {\n      if (!inTime()) { later++; return; }");
    expect(src).toContain("await bounded(r.close.slice(0, 200), CHECKS_WRITES_AT_ONCE, async id => {\n      if (!inTime()) { later++; return; }");
    expect(src).toContain("left for the next run");
    expect(CHECKS_WRITES_AT_ONCE).toBeLessThanOrEqual(3);       // the host sends six requests at a time; a write is two or three
    expect(CHECKS_WRITE_MS).toBeLessThanOrEqual(15_000);        // the daily job is given 25 s in all
  });
});
