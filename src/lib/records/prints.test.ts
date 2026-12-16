// @vitest-environment node
// Roadmap 3 part 2 · a stored page is computed only when something it is made from has moved (prints.ts), and the sweep re-times the
// rest without computing. Everything else computes: no print, a malformed one, a moved table (a smaller count too), the clock at the
// kind's grain, the build, a changed input record, the safety net, a failed sources read, a forced sweep.
import { describe, expect, it, vi } from "vitest";
import { BRAND_SCRATCH_MS, INPUT_RECORDS, PRINT_VERSION, RECORD_PRINTS, clockAt, printDecision, printMovedBy, recordPrint, recordSourcesOf, scratchLimit, type RecordSources } from "./prints";
import { PAGES, PER_BRAND, SHARED, maxAgeOf, type RecordKind } from "./records";
import { refreshRecords, type RefreshDeps } from "./refresh.server";

const H = 3_600_000, MIN = 60_000, BUILD = "abcdef1";
const KINDS = Object.keys(RECORD_PRINTS) as RecordKind[];
const TABLES = [...new Set(KINDS.flatMap(k => [...RECORD_PRINTS[k]!.tables]))].sort();
const sources = (): RecordSources => ({ writes: Object.fromEntries(TABLES.map((t, i) => [t, 100 + i])), newest: { library_snapshots: 900, library_events: 500 }, sites: "s1" });
const T0 = Date.parse("2026-12-15T15:02:00Z"); // 10:02 am in New York
const iso = (t: number) => new Date(t).toISOString();
const keyOf = (k: RecordKind) => (k in PER_BRAND || k in SHARED ? k : `${k}:x`);

const db = vi.hoisted(() => ({ stamped: [] as string[], upserts: [] as unknown[], checks: [] as unknown[], rows: new Map<string, { body_hash: string; computed_at: string }>() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: (table: string) => {
  let op = "select";
  const q = {
    select: () => q, update: () => { op = "update"; return q; },
    upsert: (r: unknown) => { (table === "read_record_checks" ? db.checks : db.upserts).push(r); return Promise.resolve({ data: null, error: null }); },
    in: (_c: string, k: string[]) => { if (op === "update") { db.stamped.push(...k); return Promise.resolve({ data: null, error: null }); } return Promise.resolve({ data: k.filter(x => db.rows.has(x)).map(key => ({ key, ...db.rows.get(key)! })), error: null }); },
  };
  return q;
} } }));

describe("the print of a record kind", () => {
  it("lists only kinds that exist, and leaves out the ones that are always computed", () => {
    for (const k of KINDS) expect(k in SHARED || k in PER_BRAND || k in PAGES).toBe(true);
    for (const k of ["brand-card", "moving-runs", "library", "front-tape", "front-cards", "front-leads", "front-first"]) {
      expect(recordPrint(k, sources(), T0, BUILD)).toBeNull();
      expect(printDecision(k, { print: { v: PRINT_VERSION }, scratch_at: iso(T0) }, null, T0)).toBe("none");
    }
    // The brand list is never followed by its write count.
    for (const k of KINDS) { expect(RECORD_PRINTS[k]!.tables).not.toContain("library_sites"); expect(RECORD_PRINTS[k]!.sites).toBe(true); }
  });
  it("is skipped when nothing moved, and computed when any one of its tables moves, up or down", () => {
    for (const k of KINDS) {
      const key = keyOf(k), stored = { print: recordPrint(key, sources(), T0, BUILD), scratch_at: iso(T0) };
      expect(stored.print).not.toBeNull();
      expect(printDecision(key, stored, recordPrint(key, sources(), T0 + 16 * MIN, BUILD), T0 + 16 * MIN)).toBe("skip");
      for (const t of TABLES) for (const by of [1, -50]) { // -50: the counters started again from zero (the database restarted)
        const s = sources(); s.writes[t]! += by;
        expect([k, t, by, printDecision(key, stored, recordPrint(key, s, T0 + 16 * MIN, BUILD), T0 + 16 * MIN)]).toEqual([k, t, by, RECORD_PRINTS[k]!.tables.includes(t) ? "moved" : "skip"]);
      }
      // A table of the list whose count is not known: no print, so compute.
      const s = sources(); delete s.writes[RECORD_PRINTS[k]!.tables[0]!];
      expect(printDecision(key, stored, recordPrint(key, s, T0, BUILD), T0)).toBe("none");
    }
  });
  it("moves with a newest row, the brand list, an input record and (where the body reads a switch) the build", () => {
    for (const k of KINDS) {
      const key = keyOf(k), cfg = RECORD_PRINTS[k]!, stored = { print: recordPrint(key, sources(), T0, BUILD, { signals: "a", "site-index": "b" }), scratch_at: iso(T0) }, t = T0 + MIN;
      const now = (f: (s: RecordSources) => void, build = BUILD, changed: Record<string, string | null> | null = { signals: "a", "site-index": "b" }) => { const s = sources(); f(s); return printDecision(key, stored, recordPrint(key, s, t, build, changed), t); };
      expect(now(() => undefined)).toBe("skip");
      expect(now(s => { s.newest["library_snapshots"] = 901; })).toBe("moved");
      expect(now(s => { s.sites = "s2"; })).toBe("moved");
      expect(now(s => { s.sites = null; })).toBe("none");
      expect(now(() => undefined, "1234567")).toBe(cfg.build ? "moved" : "skip");
      expect(now(() => undefined, "unknown")).toBe(cfg.build ? "none" : "skip");
      const other = INPUT_RECORDS.find(r => r !== key)!;
      expect(now(() => undefined, BUILD, { signals: "a", "site-index": "b", [other]: "later" })).toBe("moved");
      expect(now(() => undefined, BUILD, null)).toBe("none"); // the input records' changes could not be read
    }
    // A record's own change is not in its print (it would compute itself again).
    expect(recordPrint("signals", sources(), T0, BUILD, { signals: "x" })!.rec).not.toHaveProperty("signals");
  });
  it("moves with the clock at the kind's grain and not inside it", () => {
    expect(clockAt("hour", T0)).toBe(clockAt("hour", T0 + 57 * MIN));
    expect(clockAt("hour", T0)).not.toBe(clockAt("hour", T0 + 58 * MIN));
    // The New York day turns at 5:00 am UTC in winter and 4:00 am UTC in summer.
    expect(clockAt("day", Date.parse("2026-12-16T04:59:00Z"))).toBe("2026-12-15");
    expect(clockAt("day", Date.parse("2026-12-16T05:00:00Z"))).toBe("2026-12-16");
    expect(clockAt("day", Date.parse("2026-07-02T03:59:00Z"))).toBe("2026-07-01");
    expect(clockAt("day", Date.parse("2026-07-02T04:00:00Z"))).toBe("2026-07-02");
    for (const k of KINDS) {
      const key = keyOf(k), stored = { print: recordPrint(key, sources(), T0, BUILD), scratch_at: iso(T0 + 57 * MIN) };
      const at = (t: number) => printDecision(key, { ...stored, scratch_at: iso(t - MIN) }, recordPrint(key, sources(), t, BUILD), t);
      expect(at(T0 + 57 * MIN)).toBe("skip");
      expect(at(T0 + 58 * MIN)).toBe(RECORD_PRINTS[k]!.clock === "hour" ? "clock" : "skip");
      expect(at(Date.parse("2026-12-16T05:00:00Z"))).toBe("clock");
    }
  });
  it("the safety net: computed from scratch at half the max age, per-brand sets every 12 hours, whatever the print says", () => {
    expect(scratchLimit("signals")).toBe(maxAgeOf("signals") / 2);
    expect(scratchLimit("data-story:x")).toBe(3 * H);
    expect(scratchLimit("brand-sector")).toBe(12 * H);
    expect(BRAND_SCRATCH_MS).toBe(12 * H);
    for (const k of KINDS) {
      const key = keyOf(k), print = recordPrint(key, sources(), T0, BUILD), lim = scratchLimit(key);
      expect(printDecision(key, { print, scratch_at: iso(T0 - lim + 1) }, print, T0)).toBe("skip");
      expect(printDecision(key, { print, scratch_at: iso(T0 - lim) }, print, T0)).toBe("scratch");
      expect(printDecision(key, { print, scratch_at: null }, print, T0)).toBe("scratch");
      expect(printDecision(key, { print, scratch_at: "not a time" }, print, T0)).toBe("scratch");
      expect(printDecision(key, { print, scratch_at: iso(T0 + H) }, print, T0)).toBe("scratch"); // a time in the future is not trusted
    }
  });
  it("a missing, unreadable, malformed or other-version print means compute", () => {
    const print = recordPrint("signals", sources(), T0, BUILD)!, at = iso(T0);
    expect(printDecision("signals", undefined, print, T0)).toBe("none");
    for (const bad of [null, undefined, "text", 7, [], [print], {}, { ...print, v: PRINT_VERSION + 1 }, { ...print, src: null }, { ...print, src: [] }, { ...print, clock: 5 }, { ...print, rec: undefined }])
      expect([bad, printDecision("signals", { print: bad, scratch_at: at }, print, T0)]).toEqual([bad, "none"]);
    expect(printDecision("signals", { print, scratch_at: at }, null, T0)).toBe("none");
    expect(recordPrint("signals", null, T0, BUILD)).toBeNull();
    expect(recordSourcesOf(null)).toBeNull();
    expect(recordSourcesOf({ writes: {} })).toBeNull();
    expect(recordSourcesOf({ writes: { a: 1 }, newest: {}, sites: { n: 3, print: "abc" } })).toEqual({ writes: { a: 1 }, newest: {}, sites: "abc" });
    expect(recordSourcesOf({ writes: { a: 1 }, newest: {} })!.sites).toBeNull();
  });
});

describe("which part of a print moved", () => {
  const print = recordPrint("gallery:x", sources(), T0, BUILD, { signals: "a", "site-index": "b", rebrands: null, "quarter-series": null })!;
  it("names nothing for an equal print or a clock that moved alone", () => {
    expect(printMovedBy(JSON.parse(JSON.stringify(print)), print)).toEqual([]);
    expect(printMovedBy({ ...print, clock: "2020-01-01T00" }, print)).toEqual([]);
  });
  it("names each table, input record, the brand list and the build", () => {
    const s = sources(); s.writes["asset_grids"]! += 3; s.newest["library_events"] = 501; s.sites = "s2";
    const now = recordPrint("gallery:x", s, T0, "abcdef2", { signals: "a2", "site-index": "b", rebrands: null, "quarter-series": "q" })!;
    expect(printMovedBy(print, now)).toEqual(["src:asset_grids", "src:library_events", "rec:quarter-series", "rec:signals", "sites", "build"]);
  });
  it("reads an unusable stored print as everything moved, and a table on one side only as moved", () => {
    const all = printMovedBy(null, print);
    expect(all).toEqual(expect.arrayContaining(["v", "src:asset_grids", "rec:signals", "sites", "build"]));
    expect(printMovedBy([1], print)).toEqual(all);
    expect(printMovedBy({ ...print, src: { ...print.src, gone_table: [1, null] } }, print)).toEqual(["src:gone_table"]);
  });
});

/** A sweep over a memory store: which records were computed, which were only marked unchanged. */
function sweep() {
  const st = { now: T0, src: sources() as RecordSources | null, fail: false, changed: {} as Record<string, string | null>, computed: [] as string[], written: [] as string[], unchanged: [] as [string, string[]][],
    metas: new Map<string, string>(), checks: new Map<string, { checked_at: string; print?: unknown; scratch_at?: string | null }>() };
  const domains = ["a.com", "b.com"];
  const deps: Partial<RefreshDeps> = {
    metas: async () => [...st.metas].map(([key, computed_at]) => ({ key, computed_at })),
    checks: async () => new Map(st.checks), signalsChanged: async () => null,
    sources: async () => { if (st.fail) throw new Error("down"); return { writes: st.src!.writes, newest: st.src!.newest, sites: { n: 2, print: st.src!.sites } }; },
    inputsChanged: async () => st.changed,
    unchanged: async (what, retime) => { st.unchanged.push([what, retime]); st.checks.set(what, { ...st.checks.get(what), checked_at: iso(st.now) }); for (const k of retime) st.metas.set(k, iso(st.now)); },
    write: async (rows, o) => {
      for (const r of rows) { st.metas.set(r.key, iso(st.now)); st.written.push(r.key); }
      if (o?.print != null) for (const k of o.set ? [o.set] : rows.map(r => r.key)) st.checks.set(k, { checked_at: iso(st.now), print: o.print, scratch_at: iso(st.now) });
      return rows.map(r => r.key);
    },
    card: async () => ({}), shared: async k => { st.computed.push(k); return { k }; },
    sites: async () => domains.map(domain => ({ domain, sector: "software", last_snapshot_at: null })),
    similar: async sites => { st.computed.push("brand-similar"); return sites.map(s => ({ key: `brand-similar:${s.domain}`, body: {} })); },
    sector: async sites => { st.computed.push("brand-sector"); return sites.map(s => ({ key: `brand-sector:${s.domain}`, body: {} })); },
    pageKeys: async () => ["brands-index", "data-index", "data-story:x", "collections", "collection:c:1", "gallery:default", "digest:2026-W46"],
    page: async key => { st.computed.push(key); return { key }; },
  };
  const pass = async (o: { forceSince?: number } = {}) => { st.computed = []; st.written = []; st.unchanged = []; return refreshRecords({ job: "wire", deadline: st.now + 600_000, now: () => st.now, deps, build: BUILD, ...o }); };
  return { st, pass };
}
const printed = (what: string) => (what.split(":")[0] ?? what) in RECORD_PRINTS;

describe("the sweep with prints", () => {
  it("computes everything once, then re-times what did not move without computing or writing a body", async () => {
    const { st, pass } = sweep();
    const first = await pass();
    expect(first.print_none).toBe(first.order!.length); // nothing stored: no usable print anywhere
    expect(st.computed.length).toBe(first.order!.length);
    expect(st.checks.get("signals")!.print).toEqual(recordPrint("signals", sources(), T0, BUILD));
    expect(st.checks.get("brand-sector")!.scratch_at).toBe(iso(T0));
    expect(st.checks.has("library")).toBe(false); // no print for a kind that is always computed
    const bodies = new Map(st.metas);
    st.now = T0 + 32 * MIN; // every 15- and 30-minute record is due; the same hour
    const second = await pass();
    const due = second.order!.filter(k => !["data-index", "data-story:x"].includes(k)); // the studies are due every three hours
    expect(st.computed.sort()).toEqual(due.filter(k => !printed(k)).sort());
    expect(st.unchanged.map(u => u[0]).sort()).toEqual(due.filter(printed).sort());
    expect(second.print_skipped).toBe(due.filter(printed).length);
    expect(second.print_none).toBe(due.filter(k => !printed(k)).length);
    expect([second.print_moved, second.print_clock, second.print_scratch]).toEqual([undefined, undefined, undefined]);
    for (const k of due.filter(printed)) { expect(st.written).not.toContain(k); expect(st.metas.get(k) ?? st.metas.get(`${k}:a.com`)).toBe(bodies.get(k) ?? bodies.get(`${k}:a.com`)); }
    expect(second.checked).toEqual(expect.arrayContaining(["signals", "brand-sector:a.com", "brand-sector:b.com"]));
    // Looked at now, so not due again on the next pass a minute later.
    st.now += MIN;
    await pass();
    expect(st.unchanged).toEqual([]);
  });
  it("computes exactly the kinds that list the one table that moved", async () => {
    for (const t of TABLES) {
      const { st, pass } = sweep();
      await pass();
      st.now = T0 + 32 * MIN; st.src!.writes[t]! += 1;
      const r = await pass(), due = r.order!.filter(k => !["data-index", "data-story:x"].includes(k));
      const want = due.filter(k => !printed(k) || RECORD_PRINTS[(k.split(":")[0] ?? k) as RecordKind]!.tables.includes(t));
      expect([t, st.computed.sort()]).toEqual([t, want.sort()]);
      expect([t, r.print_moved ?? 0]).toEqual([t, want.filter(printed).length]);
    }
  });
  it("says in the pass's result which part moved, per record computed for it", async () => {
    const { st, pass } = sweep();
    await pass();
    st.now = T0 + 32 * MIN; st.src!.writes["asset_grids"]! += 1; st.changed = { signals: "later" };
    // The signals record carries neither its own time nor the picture tables: it alone is re-timed.
    const r = await pass(), moved = r.order!.filter(k => printed(k) && !["data-index", "data-story:x", "signals"].includes(k));
    const pics = moved.filter(k => RECORD_PRINTS[(k.split(":")[0] ?? k) as RecordKind]!.tables.includes("asset_grids"));
    expect(pics.length).toBeGreaterThan(0); expect(pics.length).toBeLessThan(moved.length);
    expect(r.print_moved).toBe(moved.length);
    expect(st.unchanged.map(u => u[0])).toEqual(["signals"]);
    expect(r.moved_by).toEqual({ "src:asset_grids": pics.length, "rec:signals": moved.length });
    st.now = T0 + 48 * MIN;
    expect((await pass()).moved_by).toBeUndefined();
  });
  it("computes at the hour for hour-grained kinds, at the New York day for the per-brand sets, and at the safety net", async () => {
    const { st, pass } = sweep();
    await pass();
    st.now = T0 + 60 * MIN; // 11:02 am: the next hour, the same day
    const r = await pass(), hourly = r.order!.filter(k => printed(k) && !k.startsWith("brand-") && !["data-index", "data-story:x"].includes(k));
    expect(r.print_clock).toBe(hourly.length);
    expect(st.computed).toEqual(expect.arrayContaining(hourly));
    expect(st.computed).not.toContain("brand-sector");
    expect(st.unchanged.map(u => u[0]).sort()).toEqual(["brand-sector", "brand-similar"]);
    st.now = T0 + 12 * H + MIN; // 10:03 pm the same New York day: twelve hours since the sets were computed
    const late = await pass();
    expect(st.computed).toEqual(expect.arrayContaining(["brand-sector", "brand-similar"]));
    expect(late.print_scratch).toBe(2);
    st.now = Date.parse("2026-12-16T05:10:00Z"); // 12:10 am the next New York day
    const next = await pass();
    expect(st.computed).toEqual(expect.arrayContaining(["brand-sector", "brand-similar"]));
    expect(next.print_scratch).toBeUndefined();
  });
  it("a failed sources read means every record is due by its own time, as before; a forced sweep computes", async () => {
    const { st, pass } = sweep();
    await pass();
    st.now = T0 + 32 * MIN; st.fail = true;
    const r = await pass();
    expect(st.unchanged).toEqual([]);
    expect(st.computed.sort()).toEqual(r.order!.filter(k => !["data-index", "data-story:x"].includes(k)).sort());
    expect([r.print_skipped, r.print_none, r.print_moved]).toEqual([undefined, undefined, undefined]);
    expect(r.errors).toEqual([]);
    st.fail = false; st.now += 16 * MIN;
    const forced = await pass({ forceSince: st.now });
    expect(st.unchanged).toEqual([]);
    expect(forced.print_forced).toBe(forced.order!.length);
    expect(st.computed.length).toBe(forced.order!.length);
  });
  it("a set with a brand that has no row yet is computed, and an input record that changed computes what reads it", async () => {
    const { st, pass } = sweep();
    await pass();
    st.now = T0 + 32 * MIN; st.metas.delete("brand-sector:b.com");
    await pass();
    expect(st.computed).toContain("brand-sector");
    expect(st.unchanged.map(u => u[0])).toContain("brand-similar");
    st.now += 20 * MIN; st.changed = { "site-index": iso(st.now) };
    const r = await pass();
    expect(st.computed).toEqual(expect.arrayContaining(["signals", "rebrands", "brands-index"]));
    expect(st.unchanged.map(u => u[0])).toContain("site-index"); // its own change is not in its own print
    expect(r.print_moved).toBeGreaterThan(0);
  });
});

describe("the store's part", () => {
  it("an unchanged record costs a check row and, near its limit, a time: no body, hash or print is written", async () => {
    const { markUnchanged } = await import("./store.server");
    db.stamped = []; db.upserts = []; db.checks = [];
    await markUnchanged("brand-sector", ["brand-sector:a.com"], "wire");
    await markUnchanged("signals", [], "wire");
    expect(db.upserts).toEqual([]);
    expect(db.stamped).toEqual(["brand-sector:a.com"]);
    expect(db.checks).toEqual([{ key: "brand-sector", checked_at: expect.any(String), source: "wire" }, { key: "signals", checked_at: expect.any(String), source: "wire" }]);
  });
  it("a computed record's check row carries the print and the time of the compute, changed or not", async () => {
    const { stableHash } = await import("../stable-json");
    const { writeRecordsCounted } = await import("./store.server");
    db.stamped = []; db.upserts = []; db.checks = []; db.rows.clear();
    db.rows.set("signals", { body_hash: await stableHash({ a: 1 }), computed_at: new Date(Date.now() - 10 * MIN).toISOString() });
    await writeRecordsCounted([{ key: "signals", body: { a: 2 }, source: "wire" }], { print: { v: 1 } });
    await writeRecordsCounted([{ key: "brand-similar:a.com", body: { a: 2 }, source: "wire" }], { set: "brand-similar", print: { v: 1 } });
    expect(db.checks).toEqual([[{ key: "signals", checked_at: expect.any(String), source: "wire", print: { v: 1 }, scratch_at: expect.any(String) }], [{ key: "brand-similar", checked_at: expect.any(String), source: "wire", print: { v: 1 }, scratch_at: expect.any(String) }]]);
  });
});
