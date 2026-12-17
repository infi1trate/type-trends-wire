// carouselSnapshots' per-brand reads run six at once (pooled) and give the same answer as when they ran one after another.
import { describe, it, expect } from "vitest";
import { carouselSnapshots } from "./carousel.server";

type Row = { id: number; domain: string; page_type: string; viewport: string; captured_at: string; source: string; hc?: boolean | null; hero_carousel?: boolean | null };
/** A stand-in for the anonymous client: one table, the filters this reader uses, and a count of reads in flight. */
function fakeDb(all: Row[], delayMs = 5) {
  const seen = { now: 0, most: 0, domainReads: 0, /** the order asked for by each scan for flagged captures (no brand list, no ids) */ scanOrders: [] as string[][] };
  const from = () => {
    const f: { ids?: number[]; domains?: string[]; eq: Record<string, unknown>; gt?: string; notNull?: boolean; range?: [number, number]; order: string[] } = { eq: {}, order: [] };
    const q = {
      select: () => q,
      in: (col: string, v: unknown[]) => { if (col === "id") f.ids = v as number[]; else f.domains = v as string[]; return q; },
      eq: (col: string, v: unknown) => { f.eq[col] = v; return q; },
      gt: (_c: string, v: string) => { f.gt = v; return q; },
      not: () => { f.notNull = true; return q; },
      order: (col: string) => { f.order.push(col); return q; },
      range: (a: number, b: number) => { f.range = [a, b]; return q; },
      then: (ok: (r: { data: unknown[]; error: null }) => unknown, bad?: (e: unknown) => unknown) => (async () => {
        seen.now++; seen.most = Math.max(seen.most, seen.now); if (f.domains) seen.domainReads++;
        if (!f.domains && !f.ids) seen.scanOrders.push([...f.order]);
        await new Promise(r => setTimeout(r, delayMs));
        let rows = all.filter(r => (!f.ids || f.ids.includes(r.id)) && (!f.domains || f.domains.includes(r.domain)) && (f.eq["source"] == null || r.source === f.eq["source"])
          && (f.eq["hero_carousel"] == null || r.hero_carousel === f.eq["hero_carousel"]) && (!f.gt || r.captured_at > f.gt) && (!f.notNull || r.hero_carousel != null))
          .sort((a, b) => (f.order[0] === "captured_at" ? a.captured_at.localeCompare(b.captured_at) : 0) || a.id - b.id);
        if (f.range) rows = rows.slice(f.range[0], f.range[1] + 1);
        seen.now--;
        return { data: rows.map(r => ({ ...r, hc: r.hero_carousel })), error: null };
      })().then(ok, bad),
    };
    return q;
  };
  return { db: { from } as never, seen };
}
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T00:00:00Z`;

describe("carouselSnapshots", () => {
  // 200 brands, each with an unflagged capture (asked about) and a later flagged one: every brand is read in the per-brand step.
  const brands = Array.from({ length: 200 }, (_, i) => `brand${i}.com`);
  const rows: Row[] = brands.flatMap((domain, i) => [
    { id: i + 1, domain, page_type: "home", viewport: "desktop", captured_at: day(2), source: "live", hero_carousel: null },
    { id: 1000 + i, domain, page_type: "home", viewport: "desktop", captured_at: day(9), source: "live", hero_carousel: i % 2 === 0 },
    // A flagged-true capture on another page of the same brand, so the brand is in the scan even when its home flag is false.
    { id: 2000 + i, domain, page_type: "pricing", viewport: "desktop", captured_at: day(9), source: "live", hero_carousel: true },
  ]);
  it("reads the flagged brands in groups of 25, never more than six requests at once, and inherits the nearest later flag", async () => {
    const { db, seen } = fakeDb(rows);
    const got = await carouselSnapshots(db, brands.map((_, i) => i + 1));
    expect(seen.domainReads).toBe(8); // 200 brands / 25
    expect(seen.most).toBeLessThanOrEqual(6);
    expect(seen.most).toBeGreaterThan(1);
    // Even-numbered brands' home pages are carousels on the later capture; the asked captures inherit that, odd ones do not.
    expect([...got].sort((a, b) => a - b)).toEqual(brands.map((_, i) => i).filter(i => i % 2 === 0).map(i => i + 1));
  });
  it("scans for flagged captures in time order, then id, so the database can answer from the carousel index, and pages the scan whole", async () => {
    // 1,200 flagged captures of other brands sit between the asked brand's two: the scan needs two pages to see everything.
    const many: Row[] = [
      { id: 1, domain: "asked.com", page_type: "home", viewport: "desktop", captured_at: day(2), source: "live", hero_carousel: null },
      ...Array.from({ length: 1200 }, (_, i) => ({ id: 10 + i, domain: `other${i}.com`, page_type: "home", viewport: "desktop", captured_at: day(3 + (i % 5)), source: "live", hero_carousel: true })),
      { id: 5000, domain: "asked.com", page_type: "home", viewport: "desktop", captured_at: day(20), source: "live", hero_carousel: true },
    ];
    const { db, seen } = fakeDb(many, 0);
    expect([...await carouselSnapshots(db, [1])]).toEqual([1]);
    expect(seen.scanOrders).toEqual([["captured_at", "id"], ["captured_at", "id"]]);
  });
  it("a capture that carries its own flag is not asked about again, and an archive capture never inherits", async () => {
    const own: Row[] = [
      { id: 1, domain: "a.com", page_type: "home", viewport: "desktop", captured_at: day(2), source: "live", hero_carousel: true },
      { id: 2, domain: "a.com", page_type: "home", viewport: "desktop", captured_at: day(3), source: "live", hero_carousel: false },
      { id: 3, domain: "b.com", page_type: "home", viewport: "desktop", captured_at: day(2), source: "wayback", hero_carousel: null },
      { id: 4, domain: "b.com", page_type: "home", viewport: "desktop", captured_at: day(9), source: "live", hero_carousel: true },
    ];
    const { db, seen } = fakeDb(own);
    expect([...(await carouselSnapshots(db, [1, 2, 3, null, undefined]))]).toEqual([1]);
    expect(seen.domainReads).toBe(0);
  });
});
