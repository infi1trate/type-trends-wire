// Roadmap 3 · phase 1 · brand cards by the chunk and the sweep's rebrands record, against a stand-in database (the style of
// stories/load-requests.test.ts): (1) a chunk of 4 and a chunk of 12 brands make the same number of requests, 12 or fewer, and each
// card is the card the brand's own reads make; (2) what a server reads once (stored records, the reader's run and its rows) does not
// grow either; (3) per-brand limits stay per brand; (4) one rebrands compute makes 15 requests or fewer and gives the chunked load's
// list; (5) in the sweep a failed chunk read, or one brand the chunk could not make, goes through the brand's own reads.
// On live data (16 Dec, 9:49 am New York time, 24 brands, 8 with no measured change): 24 of 24 cards deeply equal; a chunk of 12 made
// 10 requests (0.6–0.8 s), the brands' own reads 317 for the 24. The rebrands list: 839 rows deeply equal, 72 requests before, 21 after
// on a fresh server (15 once the server holds the reader's run): the changes (6 pages) and the wire (3) page 1,000 rows at a time.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = Date.parse("2026-12-16T15:00:00.000Z"), iso = (daysAgo: number) => new Date(NOW - daysAgo * 864e5).toISOString();
let current: ReturnType<typeof standIn>;
vi.mock("./mcp/supabase", async real => ({ ...(await real<typeof import("./mcp/supabase")>()), supabaseAnon: () => current.db }));
vi.unmock("./signals.server"); // the suite's setup stands in an empty forecast; here the stored signals record is read from the stand-in
const name = (i: number) => `b${String(i).padStart(3, "0")}.com`;

async function fixture(brands: number, o: { captures?: number } = {}) {
  const { packSnapshot } = await import("./signal-pack");
  const t: Record<string, Row[]> = { library_sites: [], library_snapshots: [], library_tags: [], library_events: [], library_site_history_rows: [], site_thumbs: [], forecast_runs: [], forecasts: [], weekly_briefs: [], chart_cards: [], forecast_calls: [], wire_items: [], font_catalog: [{ key: "inter", family: "Inter", source: "google" }, { key: "lora", family: "Lora", source: "google" }], change_checks: [], library_event_marks: [], read_records: [] };
  const sectors = ["saas", "media", "studios", "retail"];
  let sid = 0, eid = 0, cid = 0, tid = 0;
  for (let i = 0; i < brands; i++) {
    const domain = name(i), sector = sectors[i % 4]!, days = Array.from({ length: o.captures ?? 4 }, (_, k) => (o.captures ?? 4) - k);
    t["library_sites"]!.push({ domain, name: `Brand ${i}`, sector, active: i % 10 !== 9, last_snapshot_at: iso(1), last_change_at: i % 2 ? null : iso(1), category: null, subcategory: null });
    const ids: number[] = [];
    days.forEach((d, c) => {
      const id = ++sid, last = c >= days.length - 2, dark = last && i % 2 === 0, family = last && i % 6 === 0 ? "Lora" : i % 3 ? "Inter" : "Custom Sans", hero = c === days.length - 1 && i % 5 === 0 ? "video" : "image";
      const signals = { layout: { hero_media: hero }, type: { rendered: { h1: { family, size: 48 }, body: { family: "Inter" } } }, color: { theme: dark ? "dark" : "light", page_bg: dark ? "#000000" : "#ffffff", accent: "#ff0066", palette: [dark ? "#000000" : "#ffffff", "#ff0066"] } };
      t["library_snapshots"]!.push({ id, domain, page_type: "home", viewport: "desktop", source: "live", captured_at: iso(d), signals, hero, theme: signals.color.theme, h1: family, body: "Inter", bg: signals.color.page_bg, accent: "#ff0066", palette: signals.color.palette, hero_media: hero, archive_url: null });
      t["library_tags"]!.push({ snapshot_id: id, tags: { confidence: 0.9, hero_layout: "split", aesthetic: ["minimal"], tone: ["plain"] } });
      ids.push(id);
    });
    if (i % 2 === 0) for (const [type, before, after] of [["theme_flip", { theme: "light" }, { theme: "dark" }], ...(i % 6 === 0 ? [["type_change", { h1: "Custom Sans" }, { h1: "Lora" }]] : []), ["new_surface", {}, { page: "pricing" }]] as [string, Row, Row][]) {
      const id = ++eid;
      t["library_events"]!.push({ id, domain, type, before, after, detected_at: iso(type === "new_surface" ? 0.5 : 1), effective_at: iso(1), source: "live", page_type: "home", viewport: "desktop", sector, summary: null, snapshot_id: ids.at(-2), prev_snapshot_id: ids.at(-3) });
      if (type !== "new_surface" && i % 4 === 0) t["change_checks"]!.push({ id: ++cid, event_id: id, verdict: "confirmed", pass_fields: Object.keys(after), fields: Object.fromEntries(Object.keys(after).map(k => [k, { verdict: "confirmed", failed: [] }])) });
    }
    // An archive change (never checked: it passes the integrity split as it is), so the rebrands load has captures' sides to read.
    if (i % 3 === 0) for (const [type, before, after] of [["theme_flip", { theme: "light" }, { theme: "dark" }], ["type_change", { h1: "Custom Sans" }, { h1: "Lora" }], ["palette_shift", { accent: "#111111" }, { accent: "#ff0066" }]] as [string, Row, Row][])
      t["library_events"]!.push({ id: ++eid, domain, type, before, after, detected_at: iso(2), effective_at: iso(2), source: "wayback", page_type: "home", viewport: "desktop", sector, summary: null, snapshot_id: ids.at(-1), prev_snapshot_id: ids.at(-2) });
    t["library_site_history_rows"]!.push({ domain, now: true, theme: i % 2 === 0 ? "dark" : "light", h1_family: "Inter", webfont: true, h1_tracking: 0, css_features: [], frameworks: [], hero_media: "image", ai_tags: null });
    for (const viewport of ["desktop", "mobile"]) t["site_thumbs"]!.push({ id: ++tid, domain, captured_at: iso(viewport === "desktop" ? 1 : 2), viewport, path: `${domain}/${viewport}.webp`, width: 1280, height: 800, bytes: 1000, variants: [] });
    t["read_records"]!.push({ key: `brand-similar:${domain}`, body: { items: [], enough: false, basis: 0, line: `Similar to ${domain}.` }, computed_at: iso(0) });
  }
  [17, 18, 19].forEach((id, k) => {
    t["forecast_runs"]!.push({ id, computed_at: iso(14.5 - k * 7), panel_step_id: 1, status: "ok", data_through: iso(1) }); t["weekly_briefs"]!.push({ run_id: id });
    for (const scope of ["all", ...sectors]) for (const value of ["dark", "light"]) t["forecasts"]!.push({ run_id: id, dimension: "theme", value, scope, status: "ok", stage: value === "dark" ? "emerging" : "established", momentum: 0.1, current_share: value === "dark" ? 0.2 + k * 0.05 : 0.7, next_wave_score: 1, present: ["share"], sites: 100, usable: 8, sample: { q: "2026-Q4", n: 20, s: 0.2 } });
  });
  for (let i = 0; i < 40; i++) t["wire_items"]!.push({ id: i + 1, title: i === 3 ? "Brand 0 unveils a new identity" : `Design story ${i}`, url: `https://news.example/${i}`, source: "It's Nice That", source_kind: i === 38 ? "alert" : "rss", published_at: iso(i / 2), excerpt: "A story" });
  // The three stored records a card reads (a server reads each once and keeps it).
  t["read_records"]!.push({ key: "site-index", computed_at: iso(0), body: t["library_sites"]!.filter(s => s["active"]).map(s => ({ domain: s["domain"], name: s["name"], sector: s["sector"], captured: iso(1), traits: ["theme:dark"] })) },
    { key: "signals", computed_at: iso(0), body: packSnapshot({ run_id: 19, computed_at: iso(0.5), prev_runs: [18, 17], rows: t["forecasts"]!.filter(f => f["run_id"] === 19) as never, prev: [] }) },
    { key: "rebrands", computed_at: iso(0), body: { rows: [], data_through: iso(1) } });
  return t;
}

/** A stand-in for the database API: filters, order, range and limit over rows in memory, the functions restated in code, and a count
 *  of every request by table or function. Selects are not applied (rows carry the aliased columns the readers ask for). */
function standIn(t: Record<string, Row[]>, o: { fail?: string } = {}) {
  const by: Record<string, number> = {}, snapById = new Map(t["library_snapshots"]!.map(s => [s["id"], s])), tagOf = new Map(t["library_tags"]!.map(x => [x["snapshot_id"], x]));
  const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as number) < (b as number) ? -1 : 1);
  const query = (target: string, rows: () => Row[]) => {
    const f: ((r: Row) => boolean)[] = [], ord: [string, boolean][] = []; let lo = 0, hi = Infinity, single = false;
    const q: Row = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => { by[target] = (by[target] ?? 0) + 1; if (o.fail === target || `${o.fail}_v2` === target) return Promise.resolve({ data: null, error: new Error(`${target} failed`) }).then(ok, bad); let out = rows().filter(r => f.every(g => g(r))); for (const [c, asc] of [...ord].reverse()) out = [...out].sort((a, b) => (asc ? 1 : -1) * cmp(a[c], b[c])); out = out.slice(lo, hi); return Promise.resolve({ data: single ? out[0] ?? null : out, error: null }).then(ok, bad); };
      const op: Record<string, (c: string, v: any) => void> = { // eslint-disable-line @typescript-eslint/no-explicit-any
        eq: (c, v) => f.push(r => r[c] === v), neq: (c, v) => f.push(r => r[c] !== v), gte: (c, v) => f.push(r => r[c] >= v), lte: (c, v) => f.push(r => r[c] <= v),
        in: (c, v) => { const s = new Set(v); f.push(r => s.has(r[c])); },
        order: (c, x) => { ord.push([c, (x as { ascending?: boolean } | undefined)?.ascending !== false]); }, range: (a, b) => { lo = a as unknown as number; hi = b + 1; }, limit: n => { hi = lo + (n as unknown as number); },
        maybeSingle: () => { single = true; },
      };
      return (...a: unknown[]) => { op[m]?.(a[0] as string, a[1]); return q; };
    } });
    return q;
  };
  const latest = (id: number) => t["change_checks"]!.filter(c => c["event_id"] === id).sort((a, b) => b["id"] - a["id"])[0];
  const fns: Record<string, (a: Row) => Row[]> = {
    change_checks_latest_for: a => [...new Set(a["_ids"] as number[])].flatMap(id => { const c = latest(id); return c ? [c] : []; }),
    story_build_checks: a => { const want = new Set(a["p_ids"] as number[]); return t["library_events"]!.filter(e => want.has(e["id"])).sort((x, y) => x["id"] - y["id"]).map(e => { const c = latest(e["id"]); return { event_id: e["id"], verdict: c?.["verdict"] ?? null, pass_fields: c?.["pass_fields"] ?? null, fields: c?.["fields"] ?? null, marks: null, newest_capture: null }; }); },
    story_build_sides: a => (a["p_ids"] as number[]).map(id => snapById.get(id)).filter((s): s is Row => !!s).sort((x, y) => x["id"] - y["id"]).map(s => ({ ...s, tags: tagOf.get(s["id"])?.["tags"] ?? null })),
    story_build_google_fonts: a => { const w = new Set((a["p_families"] as string[]).map(x => x.toLowerCase())); return t["font_catalog"]!.filter(x => x["source"] === "google" && w.has(x["family"].toLowerCase())).map(x => ({ family: x["family"] })); },
  };
  const db = { from: (table: string) => query(table, () => t[table === "library_event_feed" ? "library_events" : table] ?? []), rpc: (asked: string, a: Row = {}) => { const fn = asked.replace(/_v2$/, ""); if (!fns[fn]) throw new Error(`no stand-in for ${asked}`); let got: Row[] | null = null; return query(`rpc:${asked}`, () => (got ??= fns[fn]!(a))); } };
  return { db, by, total: () => Object.values(by).reduce((x, y) => x + y, 0), reset: () => { for (const k of Object.keys(by)) delete by[k]; } };
}
const fresh = async (t: Record<string, Row[]>, o: { fail?: string } = {}) => { current = standIn(t, o); (await import("./memo")).clearAllMemosForDev(); };
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v ?? null));

describe("brand cards by the chunk", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); return () => { vi.useRealTimers(); }; });

  it("makes the same requests for a chunk of 4 and a chunk of 12, twelve or fewer, and the cards the brands' own reads make", async () => {
    const t = await fixture(40), { computeBrandCards } = await import("./brand-cards.server"), { computeBrandCardEach } = await import("./brand-read.server");
    const counted = async (domains: string[]) => {
      await fresh(t);
      const cold = await computeBrandCards(domains), coldBy = { ...current.by }, coldTotal = current.total();
      current.reset(); // the same server, its stored records and reader's run now held: what every later chunk of a pass costs
      const cards = await computeBrandCards(domains);
      expect(plain(cards)).toEqual(plain(cold));
      return { cards, by: { ...current.by }, total: current.total(), coldBy, coldTotal };
    };
    const four = await counted([0, 1, 2, 3].map(i => name(i + 20))), twelve = await counted(Array.from({ length: 12 }, (_, i) => name(i)));
    expect(twelve.by).toEqual(four.by);
    expect(twelve.total).toBe(four.total);
    expect(twelve.total).toBeLessThanOrEqual(12);
    expect(twelve.by).toEqual({ library_sites: 1, library_site_history_rows: 1, library_event_feed: 1, site_thumbs: 1, forecast_runs: 1, library_snapshots: 2, read_records: 1, "rpc:story_build_checks": 1, font_catalog: 1 });
    // What a server reads once: three stored records, the reader's run (its list and which runs have outputs) and that run's rows.
    expect(twelve.coldBy).toEqual(four.coldBy);
    expect(twelve.coldTotal - twelve.total).toBe(3 + 4 + 1);
    // The same cards as each brand's own reads; an inactive brand is null either way.
    await fresh(t);
    const each = await Promise.all(Array.from({ length: 12 }, (_, i) => computeBrandCardEach(name(i))));
    const perCard = current.total() / 12;
    expect(plain(twelve.cards)).toEqual(plain(each));
    expect(twelve.cards[9]).toBeNull();
    expect(twelve.cards.filter(c => c).length).toBe(11);
    expect(perCard).toBeGreaterThan(8); // the brands' own reads: more than eight requests a card
    console.info("card requests · chunk of 4:", four.total, "· chunk of 12:", twelve.total, "· once a server:", twelve.coldTotal - twelve.total, "· a brand's own reads, each:", perCard.toFixed(1));
  }, 60_000);

  it("keeps a per-brand limit per brand: each brand's newest eight captures settle its own hero, however many the chunk holds", async () => {
    const t = await fixture(12, { captures: 30 }), { computeBrandCards } = await import("./brand-cards.server"), { computeBrandCardEach } = await import("./brand-read.server");
    await fresh(t);
    const domains = Array.from({ length: 12 }, (_, i) => name(i)), cards = await computeBrandCards(domains);
    await fresh(t);
    expect(plain(cards)).toEqual(plain(await Promise.all(domains.map(d => computeBrandCardEach(d)))));
  }, 60_000);

  it("a failed chunk read throws, and one brand's card through `computeBrandCard` then comes from its own reads", async () => {
    const t = await fixture(8), { computeBrandCards } = await import("./brand-cards.server"), { computeBrandCard, computeBrandCardEach } = await import("./brand-read.server");
    await fresh(t);
    const want = plain(await computeBrandCardEach(name(0)));
    await fresh(t, { fail: "read_records" }); // the chunk's read of the stored similar records
    await expect(computeBrandCards([name(0), name(1)])).rejects.toThrow();
    await fresh(t, { fail: "rpc:story_build_checks" }); // the function: the chunk falls back to each brand's own check read
    expect(plain((await computeBrandCards([name(0)]))[0])).toEqual(want);
    expect(current.by["rpc:change_checks_latest_for"]).toBeGreaterThan(0);
    expect(plain(await computeBrandCard(name(0)))).toEqual(want);
  }, 60_000);
});

describe("the sweep's rebrands record", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); return () => { vi.useRealTimers(); }; });
  it("makes 15 requests or fewer for one compute and gives the chunked load's list", async () => {
    const t = await fixture(566), { sweepLoad, readerRebrands } = await import("./rebrands.server");
    await fresh(t);
    const neu = await readerRebrands.compute(), by = { ...current.by }, total = current.total();
    await fresh(t);
    const old = await sweepLoad({ plain: true }), oldTotal = current.total();
    expect(plain(neu)).toEqual(plain(old));
    expect(neu.partial).toBeUndefined();
    expect(total).toBeLessThanOrEqual(15);
    expect(total).toBeLessThan(oldTotal);
    for (const fn of ["checks", "sides_v2", "google_fonts"]) expect(by[`rpc:story_build_${fn}`] ?? 0, fn).toBeGreaterThan(0);
    expect(by["rpc:story_build_sides"] ?? 0).toBe(0);
    expect(by["library_tags"] ?? 0).toBe(0);
    expect(old.rows.length).toBeGreaterThan(0);
    console.info("rebrands compute requests:", total, JSON.stringify(by), "· chunked load:", oldTotal);
  }, 60_000);
  it("falls back to the chunked reads when a function fails", async () => {
    const t = await fixture(60), { sweepLoad } = await import("./rebrands.server");
    await fresh(t);
    const want = plain(await sweepLoad({ plain: true }));
    await fresh(t, { fail: "rpc:story_build_sides" });
    expect(plain(await sweepLoad())).toEqual(want);
    expect(current.by["library_tags"]).toBeGreaterThan(0);
    expect([current.by["rpc:story_build_sides_v2"], current.by["rpc:story_build_sides"]].every(n => (n ?? 0) > 0)).toBe(true); // asked in that order, both failed
    // Turn 5 · only the `_v2` function fails: the first version answers, and the chunked reads are not made.
    await fresh(t, { fail: "rpc:story_build_sides_v2" });
    expect(plain(await sweepLoad())).toEqual(want);
    expect(current.by["rpc:story_build_sides"]).toBeGreaterThan(0);
    expect(current.by["library_tags"] ?? 0).toBe(0);
  }, 60_000);
});
