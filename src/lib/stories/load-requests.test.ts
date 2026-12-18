// Roadmap 3 · phase 1 · the story build's load against a stand-in database: (1) the build's input is deeply equal through the old readers
// (`plain`: chunked reads, no functions, no stored inputs), the new readers with nothing stored and the new readers with every stored
// input present; (2) the new load makes the same number of requests at 566 brands and at 5,660 brands with ten times the captures,
// changes and history rows, except the reads named in GROWS, which page 1,000 rows at a time.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = Date.parse("2026-12-13T15:00:00.000Z"), iso = (daysAgo: number) => new Date(NOW - daysAgo * 864e5).toISOString();
let current: ReturnType<typeof standIn>;
vi.mock("../mcp/supabase", async real => ({ ...(await real<typeof import("../mcp/supabase")>()), supabaseAnon: () => current.db }));

function fixture(brands: number) {
  const t: Record<string, Row[]> = { library_sites: [], library_snapshots: [], library_tags: [], library_events: [], library_site_history_rows: [], forecast_runs: [], forecasts: [], weekly_briefs: [], wire_items: [], trendsetters: [], font_catalog: [{ key: "inter", family: "Inter", source: "google" }, { key: "lora", family: "Lora", source: "google" }], change_checks: [], library_event_marks: [], change_judged: [] };
  const sectors = ["saas", "media", "studios", "retail"];
  let sid = 0, eid = 0;
  for (let i = 0; i < brands; i++) {
    const domain = `b${String(i).padStart(5, "0")}.com`, sector = sectors[i % 4]!;
    t["library_sites"]!.push({ domain, name: `Brand ${i}`, sector, active: i % 50 !== 49, last_snapshot_at: iso(1), site_kind: null, panel_since: i % 40 === 39 ? null : iso(300) });
    const ids: number[] = [];
    [20, 9, 3, 1].forEach((d, c) => {
      const id = ++sid, dark = c === 3 && i % 2 === 0, hc = c >= 2 ? i % 7 === 0 : undefined, family = c === 3 && i % 6 === 0 ? "Lora" : i % 3 ? "Inter" : "Custom Sans";
      const signals = { layout: { hero_media: "image", ...(hc === undefined ? {} : { hero_carousel: hc }) }, lexicon: { h1: `Headline ${i} ${dark ? "new" : "old"}`, h2: ["Sub"], ctas: ["Buy now"] }, type: { rendered: { h1: { family }, body: { family: "Inter" } } }, color: { theme: dark ? "dark" : "light", page_bg: dark ? "#000000" : "#ffffff", accent: "#ff0066", palette: [dark ? "#000000" : "#ffffff", "#ff0066"] } };
      t["library_snapshots"]!.push({ id, domain, page_type: "home", viewport: "desktop", source: "live", captured_at: iso(d), url: `https://${domain}/`, signals,
        hero_carousel: hc ?? null, hc: hc ?? null, check_fields: { rendered: signals.type.rendered, color: signals.color, layout: signals.layout, h1: signals.lexicon.h1, nav: null, prices: null, tech: null, ai_pricing: null },
        h1: family, body: "Inter", theme: signals.color.theme, bg: signals.color.page_bg, accent: "#ff0066", palette: signals.color.palette, hero_media: "image", archive_url: null, lx_h1: signals.lexicon.h1, lx_h2: ["Sub"], lx_ctas: ["Buy now"], src: "h1", ctas: ["Buy now"] });
      t["library_tags"]!.push({ snapshot_id: id, created_at: iso(d), carried_from: null, tags: { confidence: 0.9, hero_layout: "split", aesthetic: ["minimal"], tone: ["plain"] } });
      ids.push(id);
    });
    if (i % 2 === 0) for (const [type, before, after] of [["theme_flip", { theme: "light" }, { theme: "dark" }], ...(i % 6 === 0 ? [["type_change", { h1: "Custom Sans" }, { h1: "Lora" }]] : [])] as [string, Row, Row][])
      t["library_events"]!.push({ id: ++eid, domain, type, before, after, detected_at: iso(1), effective_at: iso(1), source: "live", page_type: "home", viewport: "desktop", summary: null, snapshot_id: ids[3], prev_snapshot_id: ids[2] });
    for (let q = 0; q < 9; q++) t["library_site_history_rows"]!.push({ domain, quarter: `${2024 + Math.floor(q / 4)}-Q${(q % 4) + 1}`, sector, captured_at: iso(700 - q * 80), now: q === 8, theme: q > 5 && i % 2 === 0 ? "dark" : "light", h1_family: "Inter", webfont: true, h1_tracking: 0, css_features: [], frameworks: [], hero_media: "image", ai_tags: null, h1_size_px: 48, cta_radius_bucket: "sm", whitespace_ratio: 0.5 });
  }
  [17, 18, 19].forEach((id, k) => {
    t["forecast_runs"]!.push({ id, computed_at: iso(14.5 - k * 7), panel_step_id: 1, status: "ok" }); t["weekly_briefs"]!.push({ run_id: id });
    for (const scope of ["all", ...sectors]) for (const value of ["dark", "light"]) t["forecasts"]!.push({ run_id: id, dimension: "theme", value, scope, status: "ok", stage: value === "dark" ? "emerging" : "established", momentum: 0.1, current_share: value === "dark" ? 0.2 + k * 0.05 : 0.7, next_wave_score: 1, present: ["share"], sites: 100, usable: 8, sample: { q: "2026-Q4", n: 20, s: 0.2 }, quarters: [] });
  });
  for (let i = 0; i < 40; i++) t["wire_items"]!.push({ id: i + 1, title: i === 3 ? "Brand 0 unveils a new identity" : `Design story ${i}`, url: `https://news.example/${i}`, source: "It's Nice That", source_kind: i === 38 ? "alert" : i === 39 ? "producthunt" : "rss", published_at: iso(i / 2), excerpt: "A story", ref: null, votes: 900, topics: ["design"] });
  for (let i = 0; i < 5; i++) t["trendsetters"]!.push({ run_id: 19, domain: `b${String(i).padStart(5, "0")}.com`, rank: i + 1 });
  return t;
}

/** A stand-in for the database API: plain filters, order, range and limit over rows in memory, the build's functions restated in code,
 *  and a count of every request by table or function. Selects are not applied (rows carry the aliased columns the readers ask for). */
function standIn(t: Record<string, Row[]>) {
  const by: Record<string, number> = {}, snaps = t["library_snapshots"]!, snapById = new Map(snaps.map(s => [s["id"], s])), tagOf = new Map(t["library_tags"]!.map(x => [x["snapshot_id"], x]));
  const pageOf = new Map<string, Row[]>(); for (const s of snaps) { const k = `${s["domain"]}|${s["page_type"]}|${s["viewport"]}`; pageOf.set(k, [...(pageOf.get(k) ?? []), s]); }
  const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as number) < (b as number) ? -1 : 1);
  const query = (name: string, rows: () => Row[]) => {
    const f: ((r: Row) => boolean)[] = [], ord: [string, boolean][] = []; let lo = 0, hi = Infinity;
    const q: Row = new Proxy({}, { get: (_x, m: string) => {
      if (m === "then") return (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => { by[name] = (by[name] ?? 0) + 1; let out = rows().filter(r => f.every(g => g(r))); for (const [c, asc] of [...ord].reverse()) out = [...out].sort((a, b) => (asc ? 1 : -1) * cmp(a[c], b[c])); return Promise.resolve({ data: out.slice(lo, hi), error: null }).then(ok, bad); };
      const op: Record<string, (c: string, v: any) => void> = { // eslint-disable-line @typescript-eslint/no-explicit-any
        eq: (c, v) => f.push(r => r[c] === v), neq: (c, v) => f.push(r => r[c] !== v), gt: (c, v) => f.push(r => r[c] > v), gte: (c, v) => f.push(r => r[c] >= v), lt: (c, v) => f.push(r => r[c] < v), lte: (c, v) => f.push(r => r[c] <= v),
        in: (c, v) => { const s = new Set(v); f.push(r => s.has(r[c])); }, is: (c, v) => f.push(r => (r[c] ?? null) === v),
        or: c => { const m2 = /^domain\.gt\."(.*)",and\(domain\.eq\."(.*)",quarter\.gt\."(.*)"\)$/.exec(c); if (!m2) throw new Error(`or: ${c}`); f.push(r => r["domain"] > m2[1]! || (r["domain"] === m2[2] && r["quarter"] > m2[3]!)); },
        order: (c, o) => { ord.push([c, (o as { ascending?: boolean } | undefined)?.ascending !== false]); }, range: (a, b) => { lo = a as unknown as number; hi = b + 1; }, limit: n => { hi = lo + (n as unknown as number); },
      };
      return (...a: unknown[]) => { if (m === "not") f.push(r => (r[a[0] as string] ?? null) !== a[2]); else op[m]?.(a[0] as string, a[1]); return q; };
    } });
    return q;
  };
  const latest = (id: number) => t["change_checks"]!.filter(c => c["event_id"] === id).sort((a, b) => b["id"] - a["id"])[0];
  const fns: Record<string, (a: Row) => Row[]> = {
    change_checks_latest_for: a => [...new Set(a["_ids"] as number[])].flatMap(id => { const c = latest(id); return c ? [c] : []; }),
    story_build_checks: a => { const want = new Set(a["p_ids"] as number[]); return t["library_events"]!.filter(e => want.has(e["id"])).sort((x, y) => x["id"] - y["id"]).map(e => { const c = latest(e["id"]), marks = t["library_event_marks"]!.filter(m => m["event_id"] === e["id"]), later = a["p_since"] ? (pageOf.get(`${e["domain"]}|${e["page_type"] ?? "home"}|${e["viewport"] ?? "desktop"}`) ?? []).filter(s => s["source"] === "live" && s["captured_at"] > a["p_since"]).map(s => s["captured_at"]).sort().at(-1) : null;
      return { event_id: e["id"], verdict: c?.["verdict"] ?? null, pass_fields: c?.["pass_fields"] ?? null, fields: c?.["fields"] ?? null, marks: marks.length ? marks : null, newest_capture: later ?? null }; }); },
    story_build_captures: a => { const d = new Set(a["p_domains"] as string[]), tg = new Set(a["p_tag_domains"] as string[]); return snaps.filter(s => s["source"] === "live" && d.has(s["domain"]) && s["id"] > a["p_after"]).slice(0, a["p_limit"]).map(s => ({ id: s["id"], domain: s["domain"], page_type: s["page_type"], viewport: s["viewport"], captured_at: s["captured_at"], check_fields: s["check_fields"], tags: s["page_type"] === "home" && tg.has(s["domain"]) ? tagOf.get(s["id"])?.["tags"] ?? null : null })); },
    story_build_carousel: a => (a["p_ids"] as number[]).map(id => snapById.get(id)).filter((c): c is Row => !!c).filter(c => typeof c["hero_carousel"] === "boolean" ? c["hero_carousel"] : c["source"] === "live" && ((pageOf.get(`${c["domain"]}|${c["page_type"]}|${c["viewport"]}`) ?? []).filter(k => k["source"] === "live" && k["captured_at"] > c["captured_at"] && typeof k["hero_carousel"] === "boolean").sort((x, y) => cmp(x["captured_at"], y["captured_at"]) || x["id"] - y["id"])[0]?.["hero_carousel"] ?? false)).map(c => ({ id: c["id"] })).sort((x, y) => x.id - y.id),
    story_build_sides: a => (a["p_ids"] as number[]).map(id => snapById.get(id)).filter((s): s is Row => !!s).sort((x, y) => x["id"] - y["id"]).map(s => ({ ...s, tags: tagOf.get(s["id"])?.["tags"] ?? null })),
    story_build_texts: a => (a["p_ids"] as number[]).map(id => snapById.get(id)).filter((s): s is Row => !!s).sort((x, y) => x["id"] - y["id"]).map(s => ({ id: s["id"], lx_h1: s["lx_h1"], lx_h2: s["lx_h2"], lx_ctas: s["lx_ctas"] })),
    story_build_google_fonts: a => { const w = new Set((a["p_families"] as string[]).map(x => x.toLowerCase())); return t["font_catalog"]!.filter(x => x["source"] === "google" && w.has(x["family"].toLowerCase())).map(x => ({ family: x["family"] })); },
    story_build_readings: () => [],
  };
  const db = { from: (name: string) => query(name, () => t[name === "library_snapshot_fields" ? "library_snapshots" : name] ?? []), rpc: (asked: string, a: Row = {}) => { const fn = asked.replace(/_v2$/, ""); if (!fns[fn]) throw new Error(`no stand-in for ${asked}`); let got: Row[] | null = null; return query(`rpc:${asked}`, () => (got ??= fns[fn]!(a))); } };
  return { db, by, total: () => Object.values(by).reduce((x, y) => x + y, 0), reset: () => { for (const k of Object.keys(by)) delete by[k]; } };
}

async function load(t: Record<string, Row[]>, o: { plain?: boolean; stored?: Map<string, { print: unknown; value: unknown }> } = {}) {
  current = standIn(t);
  (await import("../memo")).clearAllMemosForDev(); // every load reads as a fresh server does
  const { loadInput } = await import("./build.server"), { newTiming } = await import("./build-timing");
  const timing = newTiming(), saved = new Map<string, { print: unknown; value: unknown }>(), sources = { writes: Object.fromEntries(Object.keys(t).map(k => [k, 1])), newest: {} };
  const input = await loadInput({ days: 7, allRuns: false, realRunIds: [], now: NOW, timing, admin: current.db as never, ...(o.plain ? { plain: true } : { store: { sources, stored: o.stored ?? new Map() }, onSave: (k, print, value) => { saved.set(k, JSON.parse(JSON.stringify({ print, value }))); } }) });
  return { input: { ...input, carousel: [...(input.carousel ?? [])].sort((a, b) => a - b) }, by: { ...current.by }, total: current.total(), saved, counts: timing.counts ?? {} };
}

describe("the story build's load", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); return () => { vi.useRealTimers(); }; });
  it("builds the same input through the old readers, the new readers, and the new readers with every stored input present", async () => {
    const t = fixture(566), old = await load(t, { plain: true }), fresh = await load(t), kept = await load(t, { stored: fresh.saved });
    // The fixture exercises the window's changes (every one judged now, so the captures are read), texts, carousel captures, both
    // history walks, the run rows and the stored inputs. It holds no confirmed measured change, so no rebrand is made and the sides and
    // Google fonts functions are not asked here: those were compared on live data (13 Dec: 40 live rebrands, equal).
    expect(old.input.events.length).toBeGreaterThan(200);
    expect(Object.keys(old.input.checks ?? {}).length).toBe((old.input.history ?? []).length);
    expect(Object.keys(old.input.texts ?? {}).length).toBeGreaterThan(400);
    expect(old.input.carousel.length).toBeGreaterThan(20);
    expect(old.input.archive.length).toBeGreaterThan(4000);
    expect(fresh.input).toEqual(old.input);
    expect(kept.input).toEqual(old.input);
    expect([...fresh.saved.keys()].sort()).toEqual(["rebrands", "run:1", "run:2", "run:3"]);
    expect(kept.saved.size).toBe(0);
    expect(kept.counts).toMatchObject({ rebrands_stored: 1, runs_stored: 3 });
    expect(fresh.counts).toMatchObject({ rebrands_stored: 0, runs_stored: 0 });
    // Fewer requests each step: the old readers ask per 25 brands, per 100 and per 200 captures.
    expect(fresh.total).toBeLessThan(old.total / 2);
    expect(kept.total).toBeLessThan(fresh.total);
    for (const fn of ["checks", "captures", "carousel_v2", "texts_v2"]) expect(fresh.by[`rpc:story_build_${fn}`] ?? 0, fn).toBeGreaterThan(0);
  }, 60_000);

  it("makes the same number of requests at 566 and at 5,660 brands, except the reads that page 1,000 rows at a time", async () => {
    const small = fixture(566), big = fixture(5660), pagesOf = (rows: number) => Math.floor(rows / 1000) + 1, n = (t: Record<string, Row[]>, k: string, f: (r: Row) => boolean = () => true) => t[k]!.filter(f).length;
    const a = await load(small), b = await load(big), ka = await load(small, { stored: a.saved }), kb = await load(big, { stored: b.saved });
    // Each read that grows, and its growth: pages = rows / 1,000 of the rows it walks, counted from the fixture. Nothing else grows.
    const GROWS = (t: Record<string, Row[]>, stored: boolean): Record<string, number> => {
      const changes = n(t, "library_events"), changed = new Set(t["library_events"]!.map(e => e["domain"])), cited = new Set(t["library_events"]!.flatMap(e => [e["snapshot_id"], e["prev_snapshot_id"]])).size, week = n(t, "library_snapshots", s => s["captured_at"] >= iso(8));
      return {
        library_sites: pagesOf(n(t, "library_sites")) + pagesOf(n(t, "library_sites", r => r["active"])),      // every brand, read once; and the census surfaces' own read of the active brands
        library_site_history_rows: pagesOf(n(t, "library_site_history_rows", r => r["now"])) + pagesOf(n(t, "library_site_history_rows", r => !r["now"])), // the two history walks
        library_events: pagesOf(changes) * (stored ? 1 : 2),                                                    // the window's changes; and every measured change when rebrands are computed
        "rpc:story_build_checks": pagesOf(changes) * (stored ? 1 : 2),                                         // their checks, marks and newest captures
        "rpc:story_build_captures": pagesOf(n(t, "library_snapshots", s => changed.has(s["domain"]))),         // captures of the brands with a change to judge
        "rpc:story_build_texts_v2": pagesOf(cited),                                                                // captures the window's changes cite
        library_snapshots: 2 * (2 + 6 * pagesOf(week / 6)),                                                     // the census and the surfaces: two bounds and six id slices of the last eight days' captures, each
      };
    };
    const check = (x: typeof a, y: typeof a, stored: boolean) => {
      const gs = GROWS(small, stored), gb = GROWS(big, stored);
      for (const k of new Set([...Object.keys(x.by), ...Object.keys(y.by)])) {
        if (k in gb) { expect(x.by[k] ?? 0, `${k} at 566`).toBe(gs[k]); expect(y.by[k] ?? 0, `${k} at 5,660`).toBe(gb[k]); }
        else expect(y.by[k] ?? 0, k).toBe(x.by[k] ?? 0);
      }
    };
    check(a, b, false); check(ka, kb, true);
    console.info("load requests · 566 brands:", a.total, "(stored inputs present:", ka.total + ")", "· 5,660 brands:", b.total, "(stored inputs present:", kb.total + ")");
    console.info("by target at 5,660, nothing stored:", JSON.stringify(b.by));
    expect(ka.total).toBeLessThanOrEqual(50);
  }, 120_000);
});
