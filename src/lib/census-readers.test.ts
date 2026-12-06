// @vitest-environment node
// 6 Dec 2026 · the census's two capture reads go as id slices side by side instead of pages one after another. These tests hold both
// to the old readers' answers on the same rows: the same captures, in the same order.
import { describe, expect, it, vi } from "vitest";
import { CENSUS_DAYS } from "./census";

type Row = Record<string, unknown>;
const table: Row[] = [];
let live = 0, most = 0, requests = 0;
/** A small stand-in for the query builder: filters, orders, range/limit, then the rows (after a tick, so overlap can be counted). */
function from(_table: string) {
  let rows = [...table];
  const orders: { col: string; asc: boolean }[] = [];
  let sorted = false;
  const sort = () => { if (sorted) return; sorted = true; rows.sort((a, b) => { for (const o of orders) { const x = a[o.col] as never, y = b[o.col] as never; if (x !== y) return (x < y ? -1 : 1) * (o.asc ? 1 : -1); } return 0; }); };
  const q = {
    select: (_c: string) => q,
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q; },
    in: (c: string, vs: unknown[]) => { rows = rows.filter(r => vs.includes(r[c])); return q; },
    gte: (c: string, v: never) => { rows = rows.filter(r => (r[c] as never) >= v); return q; },
    lte: (c: string, v: never) => { rows = rows.filter(r => (r[c] as never) <= v); return q; },
    lt: (c: string, v: never) => { rows = rows.filter(r => (r[c] as never) < v); return q; },
    order: (col: string, o: { ascending?: boolean } = {}) => { orders.push({ col, asc: o.ascending !== false }); return q; },
    range: (f: number, t: number) => { sort(); rows = rows.slice(f, t + 1); return q; },
    limit: (n: number) => { sort(); rows = rows.slice(0, n); return q; },
    then: (ok: (v: { data: Row[]; error: null }) => unknown) => {
      sort(); requests++; live++; most = Math.max(most, live);
      return new Promise<{ data: Row[]; error: null }>(r => setTimeout(() => { live--; r({ data: rows, error: null }); }, 2)).then(ok);
    },
  };
  return q;
}
const db = { from } as never;
vi.mock("./mcp/supabase", () => ({ supabaseAnon: () => db }));

const now = Date.parse("2026-12-06T22:00:00Z");
function seed() {
  table.length = 0;
  let id = 17000;
  const pages = ["home", "product", "pricing", "about", "careers"];
  for (let day = 12; day >= 0; day--) for (let b = 0; b < 420; b++) {
    if ((b + day) % 3 === 0) continue;
    const at = new Date(now - day * 864e5 - (b % 24) * 3_600_000 + 60_000).toISOString();
    for (const [p, page] of pages.entries()) {
      if (p && (b + p + day) % 4) continue;
      table.push({
        id: id++, domain: `brand${b}.com`, page_type: page, captured_at: at, source: (b + day) % 29 === 0 ? "wayback" : "live", viewport: b % 31 === 0 ? "mobile" : "desktop", run_id: 900 + day, url: `https://brand${b}.com/${p ? page : ""}`,
        src: b % 5 ? "h1" : null, h1: b % 7 ? `Headline ${b}` : null, ctas: b % 2 ? ["Start free", 7, "Book a demo"] : null,
        theme: b % 2 ? "dark" : "light", accent: "#ff5500",
      });
    }
  }
}
/** The old readers, word for word: the whole filtered set by id, a thousand rows a request, one request after another. */
async function oldPages(filter: (r: Row) => boolean): Promise<Row[]> {
  const all = table.filter(filter).sort((a, b) => (a["id"] as number) - (b["id"] as number)), out: Row[] = [];
  for (let f = 0; f < 40000; f += 1000) { const part = all.slice(f, f + 1000); out.push(...part); if (part.length < 1000) break; }
  return out;
}

describe("the census's capture reads", () => {
  it("censusCaptures gives the old reader's captures in its order, with requests side by side", async () => {
    seed(); most = 0; requests = 0;
    const { censusCaptures } = await import("./census.server");
    const got = await censusCaptures(db, now);
    const since = new Date(now - CENSUS_DAYS * 864e5).toISOString(), until = new Date(now).toISOString();
    const want = (await oldPages(r => r["source"] === "live" && r["page_type"] === "home" && r["viewport"] === "desktop" && (r["captured_at"] as string) >= since && (r["captured_at"] as string) <= until))
      .map(r => ({ id: r["id"], domain: r["domain"], at: r["captured_at"], source: r["src"] ?? null, h1: r["h1"] ?? null, ctas: Array.isArray(r["ctas"]) ? (r["ctas"] as unknown[]).filter(x => typeof x === "string") : [] }));
    expect(got).toEqual(want);
    expect(got.length).toBeGreaterThan(1500);
    expect(got.every((r, i) => !i || got[i - 1]!.id < r.id)).toBe(true);
    expect(most).toBeGreaterThan(1); expect(most).toBeLessThanOrEqual(6);
  });
  it("surfaceCaptures for every brand gives the old reader's captures in its order; one brand's read is unchanged", async () => {
    seed(); most = 0;
    const { surfaceCaptures } = await import("./surfaces.server");
    const since = new Date(now - 8 * 864e5).toISOString();
    const keep = (r: Row) => r["source"] === "live" && r["viewport"] === "desktop" && ["home", "product"].includes(r["page_type"] as string) && (r["captured_at"] as string) >= since;
    const got = await surfaceCaptures({ pages: ["home", "product"], days: 8, now });
    const want = await oldPages(keep);
    expect(got.map(r => r.id)).toEqual(want.map(r => r["id"]));
    expect(got.map(r => `${r.domain} ${r.page_type} ${r.captured_at} ${r.run_id}`)).toEqual(want.map(r => `${r["domain"]} ${r["page_type"]} ${r["captured_at"]} ${r["run_id"]}`));
    expect(got.length).toBeGreaterThan(2000);
    expect(most).toBeGreaterThan(1);
    most = 0;
    const one = await surfaceCaptures({ domain: "brand7.com", pages: ["home", "product"], days: 8, now });
    expect(one.map(r => r.id)).toEqual((await oldPages(r => keep(r) && r["domain"] === "brand7.com")).map(r => r["id"]));
    expect(one.length).toBeGreaterThan(0);
    expect(most).toBe(1);   // one brand: one request at a time, as before
  });
  it("an empty window reads nothing more than the two bounds", async () => {
    table.length = 0; requests = 0;
    const { censusCaptures } = await import("./census.server");
    expect(await censusCaptures(db, now)).toEqual([]);
    expect(requests).toBe(2);
  });
});
