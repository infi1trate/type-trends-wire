// The sector summary reads each brand's latest live capture in full, and nothing else in full (17 Dec 2026).
import { describe, it, expect, vi } from "vitest";
vi.mock("./mcp/supabase", () => ({ supabaseAnon: () => { throw new Error("not used here"); } }));
vi.mock("./crawl-stamp.server", () => ({ byCrawl: <T,>(f: T) => f, crawlStamp: async () => "s" }));
import { latestLiveIds, sectorLatestFrom } from "./library-store.server";

type Row = { id: number; domain: string; page_type: string; viewport: string; source: string; captured_at: string; url: string; signals: { n: number } };
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T00:00:00Z`;
/** The old way, word for word: every capture of the sector in full, newest first, then one live capture a brand. */
const oldLatest = (all: Row[], domains: string[]) => {
  const snapshots = all.filter(r => domains.includes(r.domain) && r.page_type === "home" && r.viewport === "desktop")
    .sort((a, b) => b.captured_at.localeCompare(a.captured_at) || b.id - a.id);
  return [...new Map([...snapshots].filter(s => s.source === "live").reverse().map(s => [s.domain, s])).values()];
};
/** A stand-in for the anonymous client over one table, recording what each read asked for. */
function fakeDb(all: Row[]) {
  const reads: { cols: string; ids?: number[]; rows: number }[] = [];
  const from = () => {
    const f: { cols: string; ids?: number[]; domains?: string[]; eq: Record<string, unknown>; range?: [number, number] } = { cols: "", eq: {} };
    const q = {
      select: (c: string) => { f.cols = c; return q; },
      in: (col: string, v: unknown[]) => { if (col === "id") f.ids = v as number[]; else f.domains = v as string[]; return q; },
      eq: (col: string, v: unknown) => { f.eq[col] = v; return q; },
      order: () => q,
      range: (a: number, b: number) => { f.range = [a, b]; return q; },
      then: (ok: (r: { data: unknown[]; error: null }) => unknown, bad?: (e: unknown) => unknown) => (async () => {
        let rows = all.filter(r => (!f.ids || f.ids.includes(r.id)) && (!f.domains || f.domains.includes(r.domain)) && Object.entries(f.eq).every(([k, v]) => (r as never)[k] === v))
          .sort((a, b) => b.captured_at.localeCompare(a.captured_at) || b.id - a.id);
        if (f.range) rows = rows.slice(f.range[0], f.range[1] + 1);
        const cols = f.cols.split(",");
        reads.push({ cols: f.cols, ...(f.ids ? { ids: f.ids } : {}), rows: rows.length });
        return { data: rows.map(r => Object.fromEntries(cols.map(c => [c, (r as never)[c]]))), error: null };
      })().then(ok, bad),
    };
    return q;
  };
  return { db: { from }, reads };
}
/** 130 brands; each with 9 live homepage captures, an archive capture newer than all of them, a phone capture and a pricing page. */
const brands = Array.from({ length: 130 }, (_, i) => `brand${i}.com`);
let id = 0;
const rows: Row[] = brands.flatMap((domain, b) => [
  ...Array.from({ length: 9 }, (_, k) => ({ id: ++id, domain, page_type: "home", viewport: "desktop", source: "live", captured_at: day(1 + ((k * 7 + b) % 20)), url: `https://${domain}/`, signals: { n: id } })),
  { id: ++id, domain, page_type: "home", viewport: "desktop", source: "wayback", captured_at: day(28), url: `https://${domain}/`, signals: { n: id } },
  { id: ++id, domain, page_type: "home", viewport: "mobile", source: "live", captured_at: day(27), url: `https://${domain}/`, signals: { n: id } },
  { id: ++id, domain, page_type: "pricing", viewport: "desktop", source: "live", captured_at: day(27), url: `https://${domain}/pricing`, signals: { n: id } },
]);
// Two live captures of one brand at the same moment: the larger id is the newer, as the read's order says.
rows.push({ id: ++id, domain: "brand3.com", page_type: "home", viewport: "desktop", source: "live", captured_at: day(26), url: "https://brand3.com/", signals: { n: id } });
rows.push({ id: ++id, domain: "brand3.com", page_type: "home", viewport: "desktop", source: "live", captured_at: day(26), url: "https://brand3.com/", signals: { n: id } });

describe("the sector summary's captures", () => {
  it("are the same captures, in the same order, as reading every capture in full and keeping one a brand", async () => {
    const { db } = fakeDb(rows);
    const got = await sectorLatestFrom(db, brands);
    expect(got).toEqual(oldLatest(rows, brands));
    expect(got).toHaveLength(130);
    expect(got.find(r => r.domain === "brand3.com")!.id).toBe(id);
  });
  it("reads whole readings only for those captures: stamps in pages of 1,000, then 40 ids a read", async () => {
    const { db, reads } = fakeDb(rows);
    await sectorLatestFrom(db, brands);
    const stamps = reads.filter(r => !r.ids), full = reads.filter(r => r.ids);
    expect(stamps.map(r => r.rows)).toEqual([1000, 172]); // 130 × 9 + 2 live homepage captures, no archive, phone or pricing rows
    expect(stamps.every(r => !r.cols.includes("signals"))).toBe(true);
    expect(full.map(r => r.ids!.length)).toEqual([40, 40, 40, 10]);
    expect(full.reduce((n, r) => n + r.rows, 0)).toBe(130); // 130 readings in full, where the old read carried 1,302
  });
  it("gives nothing for no brands, without a read, and leaves out a capture that is gone by the second read", async () => {
    const none = fakeDb(rows);
    expect(await sectorLatestFrom(none.db, [])).toEqual([]);
    expect(none.reads).toHaveLength(0);
    const { db } = fakeDb(rows), from = db.from;
    const gone = oldLatest(rows, brands)[5]!.id;
    const lossy = { from: () => { const q = from(); const then = q.then; q.then = ((ok: (r: { data: Row[]; error: null }) => unknown, bad?: (e: unknown) => unknown) => then((r: { data: unknown[]; error: null }) => ok({ data: (r.data as Row[]).filter(x => !("signals" in x) || x.id !== gone), error: null }), bad)) as never; return q; } };
    const got = await sectorLatestFrom(lossy, brands);
    expect(got).toHaveLength(129);
    expect(got.some(r => r.id === gone)).toBe(false);
  });
  it("picks ids by the old rule from stamps alone", () => {
    const stamps = rows.filter(r => r.page_type === "home" && r.viewport === "desktop").sort((a, b) => b.captured_at.localeCompare(a.captured_at) || b.id - a.id);
    expect(latestLiveIds(stamps)).toEqual(oldLatest(rows, brands).map(r => r.id));
  });
});
