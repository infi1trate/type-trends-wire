import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { judgePlan, stampChunks, captureKey, REJUDGE_DAYS, RULES_SINCE } from "./judge-once";
import { checksOnce } from "./integrity.server";
import { goldenChecks, goldenInput, runGolden } from "./stories/golden/run";
import type { Check } from "./integrity";

const now = Date.parse("2026-12-01T12:00:00Z"), iso = (h: number) => new Date(now - h * 36e5).toISOString();
const ev = (id: number, domain = "a.com") => ({ id, domain, page_type: "home", viewport: "desktop" });

describe("judge a change once", () => {
  it("judges only changes with no verdict, no judged time, an old judged time or a newer capture", () => {
    const events = [ev(1), ev(2), ev(3), ev(4, "b.com"), ev(5, "c.com")];
    const judged = new Map([[1, iso(2)], [3, iso(2)], [4, iso(2)], [5, iso(REJUDGE_DAYS * 24 + 1)]]);
    const newest = new Map([[captureKey("a.com", "home", "desktop"), iso(5)], [captureKey("b.com", "home", "desktop"), iso(1)]]);
    const p = judgePlan(events, new Set([1, 2, 4, 5]), judged, newest, now);
    expect(p.reuse).toEqual([1]);          // judged after its newest capture
    expect(p.judge).toEqual([2, 3, 4, 5]); // no time · no verdict · re-captured · judged too long ago
  });
  it("a judged time from before the rules changed does not count, and until that time passes everything is judged", () => {
    const events = [ev(1), ev(2)], stored = new Set([1, 2]), judged = new Map([[1, iso(10)], [2, iso(2)]]);
    expect(judgePlan(events, stored, judged, new Map(), now, iso(5))).toEqual({ judge: [1], reuse: [2] });
    expect(judgePlan(events, stored, judged, new Map(), now, iso(-1))).toEqual({ judge: [1, 2], reuse: [] }); // set ahead of the release
    expect(Number.isFinite(Date.parse(RULES_SINCE))).toBe(true);
  });
  it("the judging rules are the ones RULES_SINCE was set for (integrity.ts changed: set RULES_SINCE a little after the planned release, then update this print)", () => {
    const print = createHash("sha256").update(readFileSync("src/lib/integrity.ts", "utf8")).digest("hex").slice(0, 12);
    expect(print).toBe("f05a015f6f47");
  });
  it("stamps oldest first, in chunks", () => {
    expect(stampChunks([9, 3, 3, 7, 1], 2)).toEqual([[1, 3], [7, 9]]);
  });
  const events = (goldenInput().events as { id: number; domain: string; type: string; detected_at: string; page_type?: string | null; viewport?: string | null; source?: string | null }[]).filter(e => goldenChecks[e.id]);
  const all = new Map(Object.entries(goldenChecks).map(([k, v]) => [Number(k), v as Check]));
  const compute = async (es: typeof events) => new Map(es.map(e => [e.id, all.get(e.id)!]));
  it("reused verdicts give the same checks, and the same stories, as judging afresh (golden fixture)", async () => {
    const half = new Set(events.filter((_, i) => i % 2 === 0).map(e => e.id));
    const asked: number[] = [];
    const r = await checksOnce(events, {
      stored: async ids => new Map(ids.filter(i => half.has(i)).map(i => [i, all.get(i)!])),
      judged: async ids => new Map(ids.filter(i => half.has(i)).map(i => [i, iso(1)])),
      newest: async () => new Map(), compute: async es => { asked.push(...es.map(e => e.id)); return compute(es); },
    }, now);
    expect(new Set(asked)).toEqual(new Set(events.map(e => e.id).filter(i => !half.has(i))));
    expect(r.reused).toBe(half.size);
    const merged = Object.fromEntries(r.checks);
    expect(JSON.stringify(runGolden({ ...goldenInput(), checks: merged }).plan)).toBe(JSON.stringify(runGolden().plan));
  });
  it("a failed read judges everything, as before", async () => {
    const r = await checksOnce(events, { stored: async () => { throw new Error("x"); }, judged: async () => new Map(), newest: async () => new Map(), compute }, now);
    expect(r.reused).toBe(0);
    expect(r.judged.length).toBe(events.length);
  });
});
