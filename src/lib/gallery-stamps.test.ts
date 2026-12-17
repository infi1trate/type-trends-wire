// @vitest-environment node
// Roadmap 3 turn 4 · the collections' capture walk: every redrawable home desktop capture's id, brand, time and source comes from one
// database function in brand-and-source groups (1,000 groups a request), so the requests grow with brands and not with captures; the
// paged reader (one request per 900 captures, the database opening each capture's signals) stays as the fallback.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Snap = { id: number; domain: string; source: string; captured_at: string; sk: boolean };
const fx = vi.hoisted(() => ({ snaps: [] as Snap[], req: {} as Record<string, number>, broken: false, malformed: false, inactive: new Set<string>() }));
vi.mock("./active-sites.server", () => ({ activeRowsOnly: async <T extends { domain: string }>(rows: T[]) => rows.filter(r => !fx.inactive.has(r.domain)) }));
const hit = (t: string) => { fx.req[t] = (fx.req[t] ?? 0) + 1; };
/** `brands` brands, each with a live and an archive series, `captures` captures in all, ids interleaved across brands; one in seven has no skeleton. */
function fill(brands: number, captures: number) {
  fx.snaps = Array.from({ length: captures }, (_, k) => ({ id: 5 + k * 2, domain: `b${String(k % brands).padStart(5, "0")}.com`, source: Math.floor(k / brands) % 2 ? "live" : "wayback", captured_at: new Date(Date.UTC(2024, 0, 1) + k * 60_000).toISOString().replace("Z", "+00:00"), sk: k % 7 !== 3 }));
}
const db = {
  from: () => {
    const q = { select: () => q, eq: () => q, not: () => q, order: () => q,
      range: (f: number, t: number) => { hit("library_snapshots"); return Promise.resolve({ data: fx.snaps.filter(s => s.sk).slice(f, t + 1).map(({ id, domain, captured_at, source }) => ({ id, domain, captured_at, source })), error: null }); } };
    return q;
  },
  rpc: (name: string, a: { p_domain: string; p_source: string; p_limit: number }) => {
    hit(`rpc:${name}`);
    if (fx.broken) return Promise.resolve({ data: null, error: { message: "down" } });
    const by = new Map<string, { domain: string; source: string; ids: number[]; ats: (string | number)[] }>();
    for (const s of fx.snaps) if (s.sk) { const k = `${s.domain}|${s.source}`, g = by.get(k) ?? { domain: s.domain, source: s.source, ids: [], ats: [] }; g.ids.push(s.id); g.ats.push(fx.malformed ? 1 : s.captured_at); by.set(k, g); }
    const groups = [...by.values()].sort((x, y) => (x.domain < y.domain ? -1 : x.domain > y.domain ? 1 : x.source < y.source ? -1 : 1)).filter(g => g.domain > a.p_domain || (g.domain === a.p_domain && g.source > a.p_source));
    return Promise.resolve({ data: groups.slice(0, Math.min(a.p_limit, 1000)), error: null });
  },
} as never;
const run = async (o: { plain?: boolean } = {}) => { fx.req = {}; const rows = await (await import("./gallery.server")).drawableStamps(db, o); return { rows, req: { ...fx.req } }; };
beforeEach(() => { fx.broken = false; fx.malformed = false; fx.inactive.clear(); });

describe("the redrawable captures", () => {
  it("come from the function in 3 requests or fewer at today's size, the same rows in the same order as the paged reader", async () => {
    fill(620, 17_092); // 1,240 brand-and-source groups
    fx.inactive.add("b00007.com");
    const old = await run({ plain: true }), now = await run();
    expect(old.req).toEqual({ library_snapshots: 17 }); // 14,650 redrawable captures, 900 a page
    expect(now.req).toEqual({ "rpc:gallery_drawable_stamps": 2 });
    expect(now.rows).toEqual(old.rows);
    expect(now.rows.length).toBeGreaterThan(14_000);
    expect(now.rows.some(r => r.domain === "b00007.com")).toBe(false); // brands in the library only, as before
    expect(now.rows[0]).toEqual({ id: 5, domain: "b00000.com", at: fx.snaps[0]!.captured_at, source: "wayback" });
  });
  it("ten times the captures make the same requests; ten times the brands make one per 1,000 groups", async () => {
    fill(620, 170_920);
    expect((await run()).req).toEqual({ "rpc:gallery_drawable_stamps": 2 });
    fill(6200, 170_920); // 12,400 groups
    const big = await run();
    expect(big.req).toEqual({ "rpc:gallery_drawable_stamps": 13 });
    expect(big.rows.length).toBe(fx.snaps.filter(s => s.sk).length);
  });
  it("falls back to the paged reader when the function fails or answers a malformed group", async () => {
    fill(40, 2000);
    const old = await run({ plain: true });
    fx.broken = true;
    const down = await run();
    expect(down.rows).toEqual(old.rows);
    expect(down.req).toEqual({ "rpc:gallery_drawable_stamps": 1, library_snapshots: 2 });
    fx.broken = false; fx.malformed = true;
    expect((await run()).rows).toEqual(old.rows);
  });
});
