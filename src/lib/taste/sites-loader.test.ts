// @vitest-environment node
// 6 Dec 2026 · loadTasteSites reads each brand's newest live home capture by id instead of the whole signals of every capture. These
// tests hold it to the old loader's answer: the same sites, in the same order, with the same tags.
import { describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const calls: { table: string; cols: string; ins: number }[] = [];
/** A small stand-in for the query builder: filters, orders, range/limit, then the rows. */
function from(table: string) {
  let rows = [...(tables[table] ?? [])], cols = "", ins = 0;
  const orders: { col: string; asc: boolean }[] = [];
  const q = {
    select: (c: string) => { cols = c; return q; },
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q; },
    gte: (c: string, v: number) => { rows = rows.filter(r => (r[c] as number) >= v); return q; },
    lt: (c: string, v: number) => { rows = rows.filter(r => (r[c] as number) < v); return q; },
    in: (c: string, vs: unknown[]) => { ins = vs.length; rows = rows.filter(r => vs.includes(r[c])); return q; },
    order: (col: string, o: { ascending?: boolean } = {}) => { orders.push({ col, asc: o.ascending !== false }); return q; },
    range: (f: number, t: number) => { sort(); rows = rows.slice(f, t + 1); return q; },
    limit: (n: number) => { sort(); rows = rows.slice(0, n); return q; },
    then: (ok: (v: { data: Row[]; error: null }) => unknown) => { sort(); calls.push({ table, cols, ins }); return Promise.resolve({ data: rows, error: null }).then(ok); },
  };
  let sorted = false;
  const sort = () => { if (sorted) return; sorted = true; rows.sort((a, b) => { for (const o of orders) { const x = a[o.col] as never, y = b[o.col] as never; if (x !== y) return (x < y ? -1 : 1) * (o.asc ? 1 : -1); } return 0; }); };
  return q;
}
vi.mock("../mcp/supabase", () => ({ supabaseAnon: () => ({ from }) }));

const signals = (n: number) => ({ type: { rendered: { h1: { family: `Face ${n % 7}` }, body: { family: "Inter" } } }, color: { accent: `#${(n * 1111 % 0xffffff).toString(16).padStart(6, "0")}`, palette: [{ hex: "#112233", share: 0.5 }] }, layout: { hero_media: n % 2 ? "image" : "none" } });
function seed() {
  const domains = Array.from({ length: 240 }, (_, i) => `brand${i}.com`);
  tables["library_sites"] = domains.map((d, i) => ({ domain: d, sector: ["dev-tools", "fintech", "consumer-apps"][i % 3], active: i % 9 !== 0 }));
  const snaps: Row[] = []; let id = 1000;
  for (let week = 0; week < 6; week++) for (const [i, d] of domains.entries()) {
    if ((i + week) % 11 === 0) continue;   // a brand misses some weeks
    const day = String(1 + week * 4 + (i % 3)).padStart(2, "0");
    snaps.push({ id: id++, domain: d, captured_at: `2026-11-${day}T0${i % 5}:00:00Z`, source: i % 13 === 0 && week === 5 ? "wayback" : "live", page_type: "home", viewport: "desktop", signals: signals(id) });
    if (i % 17 === 0) snaps.push({ id: id++, domain: d, captured_at: `2026-11-${day}T0${i % 5}:00:00Z`, source: "live", page_type: "home", viewport: "desktop", signals: signals(id) });   // two captures at one time: the higher id is newer
    if (i % 5 === 0) snaps.push({ id: id++, domain: d, captured_at: `2026-11-${day}T09:00:00Z`, source: "live", page_type: "pricing", viewport: "desktop", signals: signals(id) });
  }
  tables["library_snapshots"] = snaps;
  tables["library_tags"] = snaps.filter(s => (s["id"] as number) % 3 !== 0).map(s => ({ snapshot_id: s["id"], tags: { style: `s${(s["id"] as number) % 4}`, confidence: 0.9 } }));
  tables["crawl_latest"] = []; tables["library_ai_extraction_history"] = []; tables["crawl_sites"] = [];
}

describe("the taste sites loader", () => {
  it("newestPerDomain keeps the first row of each kept domain, in the order given", async () => {
    const { newestPerDomain } = await import("./store.server");
    const rows = [{ domain: "b.com", id: 9 }, { domain: "a.com", id: 8 }, { domain: "b.com", id: 7 }, { domain: "c.com", id: 6 }, { domain: "a.com", id: 5 }];
    expect(newestPerDomain(rows, d => d !== "c.com")).toEqual([{ domain: "b.com", id: 9 }, { domain: "a.com", id: 8 }]);
    expect(newestPerDomain([], () => true)).toEqual([]);
  });
  it("gives the old loader's sites, in its order, and reads signals for one capture per active brand only", async () => {
    seed(); calls.length = 0;
    const { loadTasteSites, siteFromSignals, SIGNALS_CHUNK } = await import("./store.server");
    const got = await loadTasteSites();
    // The old loader, word for word: every live desktop home capture newest first (time, then id), the first per active brand.
    const sectors = new Map(tables["library_sites"]!.filter(s => s["active"] === true).map(s => [s["domain"] as string, s["sector"] as string]));
    const tagMap = new Map(tables["library_tags"]!.map(t => [t["snapshot_id"] as number, t["tags"]]));
    const all = tables["library_snapshots"]!.filter(s => s["source"] === "live" && s["page_type"] === "home" && s["viewport"] === "desktop")
      .sort((a, b) => (b["captured_at"] as string).localeCompare(a["captured_at"] as string) || (b["id"] as number) - (a["id"] as number));
    const want = new Map<string, unknown>();
    for (const s of all) { const d = s["domain"] as string; if (sectors.has(d) && !want.has(d)) want.set(d, siteFromSignals(d, sectors.get(d) ?? "unknown", s["captured_at"] as string, s["signals"], tagMap.get(s["id"] as number))); }
    expect(got).toEqual([...want.values()]);
    expect(got.length).toBeGreaterThan(200);
    // Whole signals are asked for by id only, a chunk at a time; the scan that finds the newest asks for three small columns.
    const wide = calls.filter(c => c.table === "library_snapshots" && /signals/.test(c.cols));
    expect(wide.length).toBe(Math.ceil(got.length / SIGNALS_CHUNK));
    expect(wide.every(c => c.ins > 0 && c.ins <= SIGNALS_CHUNK)).toBe(true);
    expect(wide.reduce((n, c) => n + c.ins, 0)).toBe(got.length);
    expect(calls.filter(c => c.table === "library_tags").every(c => c.ins > 0)).toBe(true);
  });
});
