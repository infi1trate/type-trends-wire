// The record refresh keeps to its deadline: a crawl batch only rewrites its own brands' cards, and a slow step can never hold a call
// past the deadline (fake steps, fake clock where the clock matters).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { estimateOf, refreshRecords, resetStepEstimates, sweepNote, type RefreshDeps } from "./refresh.server";
import { CUT_REST_MS, LONG_PASS_MS, SHARED, cutsFromRuns, restsAfterCut } from "./records";

vi.mock("./store.server", () => ({ recordMetas: async () => { throw new Error("real store must not be used"); }, writeRecords: async () => { throw new Error("real store must not be used"); } }));

const SITES = Array.from({ length: 300 }, (_, i) => ({ domain: `b${i}.com`, sector: "saas", last_snapshot_at: "2026-11-20T09:00:00Z" }));
function fakes(over: Partial<RefreshDeps> = {}) {
  const calls: string[] = [], written: string[] = [];
  const deps: RefreshDeps = {
    metas: async () => { calls.push("metas"); return []; }, // nothing stored yet: every shared record is due
    checks: async () => new Map(), signalsChanged: async () => null,
    write: async rows => { written.push(...rows.map(r => r.key)); return rows.map(r => r.key); },
    card: async d => { calls.push(`card ${d}`); return { d }; },
    shared: async k => { calls.push(`shared ${k}`); return {}; },
    sites: async () => { calls.push("sites"); return SITES; },
    similar: async s => { calls.push("similar"); return s.map(x => ({ key: `brand-similar:${x.domain}`, body: {} })); },
    sector: async s => { calls.push("sector"); return s.map(x => ({ key: `brand-sector:${x.domain}`, body: {} })); },
    pageKeys: async () => { calls.push("page-keys"); return ["brands-index", "data-index"]; },
    page: async k => { calls.push(`page ${k}`); return {}; },
    ...over,
  };
  return { deps, calls, written };
}
const hang = () => new Promise<never>(() => {});
/** D1c · every record stored 40 minutes ago: due, inside its limit, so not urgent (an urgent step runs whatever its estimate). */
const dueNotUrgent = (now = Date.now()) => {
  const at = new Date(now - 40 * 60_000).toISOString();
  return [...["site-index", "signals", "rebrands", "moving-runs", "quarter-series", "front-tape", "front-cards", "front-leads", "front-first", "library", "brands-index", "data-index"].map(k => ({ key: k, computed_at: at })),
    ...SITES.flatMap(x => ["brand-similar", "brand-sector", "brand-card"].map(k => ({ key: `${k}:${x.domain}`, computed_at: at })))];
};
beforeEach(() => resetStepEstimates());

describe("a crawl batch (only: captured)", () => {
  it("rewrites only its own brands' cards and ends within the 8 s limit even when every shared record is due", async () => {
    let clock = 0;
    const f = fakes({ card: async d => { f.calls.push(`card ${d}`); clock += 700; return { d }; } });
    const domains = Array.from({ length: 25 }, (_, i) => `b${i}.com`);
    const r = await refreshRecords({ job: "library", deadline: 8_000, domains, only: "captured", now: () => clock, deps: f.deps });
    expect(f.calls.every(c => c.startsWith("card "))).toBe(true);
    expect(f.written.length).toBeGreaterThan(0);
    expect(f.written.every(k => k.startsWith("brand-card:") && domains.includes(k.slice("brand-card:".length)))).toBe(true);
    expect(clock).toBeLessThanOrEqual(8_000);
    expect(r.timed_out).toBe(true); // 25 brands do not fit; the wire sweep picks up the rest
  });
  it("with time to spare it writes every captured card and nothing else", async () => {
    const f = fakes();
    const r = await refreshRecords({ job: "library", deadline: Date.now() + 30_000, domains: ["a.com", "B.com", "a.com"], only: "captured", deps: f.deps });
    expect(f.written.sort()).toEqual(["brand-card:a.com", "brand-card:b.com"]);
    expect(r.timed_out).toBe(false);
    expect(f.calls.filter(c => !c.startsWith("card "))).toEqual([]);
  });
});

describe("the full sweep", () => {
  describe("a step cut off at a deadline rests until a pass has room (6 Dec: brand-sector and the Studies home took whole passes, again and again)", () => {
    const now = () => Date.now();
    const fresh = () => new Date(now() - 30_000).toISOString();
    // Everything stored half a minute ago except the signals record, which is missing: due and urgent.
    const stored = () => [...Object.keys(SHARED).filter(k => k !== "signals"), "brands-index", "data-index"].map(k => ({ key: k, computed_at: fresh() }))
      .concat(SITES.flatMap(x => ["brand-similar", "brand-sector", "brand-card"].map(k => ({ key: `${k}:${x.domain}`, computed_at: fresh() }))));
    it("the rule", () => {
      const cut = new Date(1_000_000).toISOString();
      expect(restsAfterCut(undefined, undefined, 1_000_000, 5_000)).toBe(false);                      // never cut
      expect(restsAfterCut(cut, undefined, 1_000_000 + 60_000, 5_000)).toBe(true);                    // cut a minute ago, a short pass
      expect(restsAfterCut(cut, undefined, 1_000_000 + 60_000, LONG_PASS_MS)).toBe(false);            // a pass with room
      expect(restsAfterCut(cut, new Date(1_000_500).toISOString(), 1_000_000 + 60_000, 5_000)).toBe(false); // finished since the cut
      expect(restsAfterCut(cut, new Date(999_000).toISOString(), 1_000_000 + 60_000, 5_000)).toBe(true);    // looked at before the cut only
      expect(restsAfterCut(cut, undefined, 1_000_000 + CUT_REST_MS, 5_000)).toBe(false);              // the rest is over
    });
    it("on a short pass a recently cut step is left alone, though it is missing, and the rest of the queue runs", async () => {
      const cuts = new Map([["signals", new Date(now() - 60_000).toISOString()]]);
      const f = fakes({ metas: async () => stored(), cuts: async () => new Map(cuts), oldBuild: async () => ["data-index"] });
      const r = await refreshRecords({ job: "wire", deadline: now() + 14_000, deps: f.deps });
      expect(f.calls).not.toContain("shared signals");
      expect(r.resting).toEqual(["signals"]);
      expect(r.timed_out).toBe(true);
      expect(f.calls).toContain("page data-index");   // 14 s left: the 11 s Studies home behind it still gets its turn
      expect(sweepNote("wire", r)).toContain("1 resting after a cut");
    });
    it("on a pass with room it runs", async () => {
      const cuts = new Map([["signals", new Date(now() - 60_000).toISOString()]]);
      const f = fakes({ metas: async () => stored(), cuts: async () => new Map(cuts) });
      const r = await refreshRecords({ job: "wire", deadline: now() + 30_000, deps: f.deps });
      expect(f.calls).toContain("shared signals");
      expect(r.resting).toBeUndefined();
    });
    it("the cuts come from the sweep's own run rows: the newest per step, lists only", () => {
      const rows = [
        { at: "2026-12-06T15:46:12Z", cut: ["collection:changed-this-month:1"] },
        { at: "2026-12-06T15:16:12Z", cut: [] },
        { at: "2026-12-06T14:01:27Z", cut: ["brand-sector", "collection:changed-this-month:1"] },
        { at: "2026-12-06T13:46:10Z", cut: null }, { at: "2026-12-06T13:31:10Z", cut: "brand-sector" }, { at: "2026-12-06T13:16:10Z", cut: [7, "signals"] },
      ];
      expect([...cutsFromRuns(rows)]).toEqual([["collection:changed-this-month:1", "2026-12-06T15:46:12Z"], ["brand-sector", "2026-12-06T14:01:27Z"], ["signals", "2026-12-06T13:16:10Z"]]);
      expect([...cutsFromRuns([...rows].reverse())]).toEqual([...cutsFromRuns(rows)]);
    });
    it("a cut is named in the result (the run row carries it to the next pass), and a failed read of the cuts stops nothing", async () => {
      const f = fakes({ metas: async () => stored(), shared: () => hang(), cuts: async () => { throw new Error("job_runs cut read failed"); } });
      const r = await refreshRecords({ job: "wire", deadline: now() + 300, deps: f.deps, estimates: { metas: 5, sites: 5, "page-keys": 5, signals: 5 } });
      expect(r.cut).toEqual(["signals"]);
      expect(r.errors).toEqual([]);
    });
  });
  it("a copy from another build is due but does not jump the queue when there is no room for it (4 Dec: the Studies home blocked every pass after a deploy)", async () => {
    const now = Date.now(), fresh = new Date(now - 30_000).toISOString();
    const stored = () => [...Object.keys(SHARED), "brands-index", "data-index"].map(k => ({ key: k, computed_at: fresh }))
      .concat(SITES.flatMap(x => ["brand-similar", "brand-sector", "brand-card"].map(k => ({ key: `${k}:${x.domain}`, computed_at: fresh }))));
    // 5 s left, and the Studies home is expected to take 11 s: it is not started, and the pass says there is more to do.
    const tight = fakes({ metas: async () => stored(), oldBuild: async () => ["data-index"] });
    const r1 = await refreshRecords({ job: "wire", deadline: now + 5_000, deps: tight.deps });
    expect(tight.calls).not.toContain("page data-index");
    expect(r1.timed_out).toBe(true);
    expect(r1.cut).toEqual([]);
    // With room, it is rebuilt although it was stored 30 seconds ago; nothing else is due.
    const roomy = fakes({ metas: async () => stored(), oldBuild: async () => ["data-index"] });
    await refreshRecords({ job: "wire", deadline: now + 60_000, deps: roomy.deps });
    expect(roomy.calls.filter(c => c.startsWith("page ") || c.startsWith("shared "))).toEqual(["page data-index"]);
  });
  describe("a forced sweep handed over as a time (4 Dec: `force` made every record due on every pass, and the mark stood for five days)", () => {
    const all = (at: string) => [...Object.keys(SHARED), "brands-index", "data-index"].map(k => ({ key: k, computed_at: at }))
      .concat(SITES.flatMap(x => ["brand-similar", "brand-sector", "brand-card"].map(k => ({ key: `${k}:${x.domain}`, computed_at: at }))));
    it("what was last looked at before the mark is due once; what was looked at since is left alone", async () => {
      const now = Date.now(), before = new Date(now - 30_000).toISOString(), after = new Date(now - 5_000).toISOString(), mark = now - 10_000;
      // Nothing is due by its own period (stored 30 s ago), so only the mark makes work.
      const quiet = fakes({ metas: async () => all(before) });
      const r0 = await refreshRecords({ job: "wire", deadline: now + 60_000, deps: quiet.deps });
      expect(quiet.calls.filter(c => c.startsWith("shared ") || c.startsWith("page "))).toEqual([]);
      expect(r0.forced_left).toBeUndefined();
      const f1 = fakes({ metas: async () => all(before) });
      const r1 = await refreshRecords({ job: "wire", deadline: now + 60_000, forceSince: mark, deps: f1.deps });
      expect(f1.calls.filter(c => c.startsWith("shared ")).length).toBe(Object.keys(SHARED).length);
      expect(f1.calls).toEqual(expect.arrayContaining(["page brands-index", "page data-index", "similar", "sector"]));
      expect(r1.forced_left).toBe(0);
      // The next pass, with every record looked at after the mark: nothing is forced, whatever the mark still says.
      const f2 = fakes({ metas: async () => all(after) });
      const r2 = await refreshRecords({ job: "wire", deadline: now + 60_000, forceSince: mark, deps: f2.deps });
      expect(f2.calls.filter(c => c.startsWith("shared ") || c.startsWith("page ") || c === "similar" || c === "sector")).toEqual([]);
      expect(r2.forced_left).toBe(0);
    });
    it("a recorded check after the mark counts as a look (an unchanged record is not recomputed pass after pass)", async () => {
      const now = Date.now(), before = new Date(now - 30_000).toISOString(), mark = now - 10_000;
      const checks = new Map([...Object.keys(SHARED), "brands-index", "data-index", "brand-similar", "brand-sector"].map(k => [k, new Date(now - 2_000).toISOString()] as const));
      const f = fakes({ metas: async () => all(before), checks: async () => new Map(checks) });
      const r = await refreshRecords({ job: "wire", deadline: now + 60_000, forceSince: mark, deps: f.deps });
      expect(f.calls.filter(c => c.startsWith("shared ") || c.startsWith("page ") || c === "similar" || c === "sector")).toEqual([]);
      expect(r.forced_left).toBe(0);
    });
    it("says how much of the forced work is left when the pass runs out, so the mark stays", async () => {
      const now = Date.now(), before = new Date(now - 30_000).toISOString();
      const f = fakes({ metas: async () => all(before), shared: () => hang(), page: () => hang(), similar: () => hang(), sector: () => hang() });
      const r = await refreshRecords({ job: "wire", deadline: now + 400, forceSince: now - 10_000, deps: f.deps, estimates: Object.fromEntries([...Object.keys(SHARED), "page", "brand-similar", "brand-sector", "metas", "sites", "page-keys"].map(k => [k, 10])) });
      expect(r.forced_left).toBeGreaterThan(0);
      expect(r.timed_out).toBe(true);
    });
  });
  it("a light page finishing fast does not shrink the estimate of a heavier page of the same kind", async () => {
    // 2 Dec: collection pages shared one learned estimate, so a 0.3 s page let the slow one start with seconds too few and be cut off.
    const f = fakes({ pageKeys: async () => ["collection:light:1"] });
    const r = await refreshRecords({ job: "wire", deadline: Date.now() + 30_000, deps: f.deps });
    expect(f.calls).toContain("page collection:light:1");
    expect(r.took?.["collection:light:1"]).toBeLessThan(500);
    expect(estimateOf("collection:light:1")).toBeLessThan(500);
    expect(estimateOf("collection:heavy:1")).toBe(4_500);
  });
  const tiny = { metas: 5, sites: 5, "page-keys": 5, "card-chunk": 5, "site-index": 5, signals: 5, rebrands: 5, "moving-runs": 5, "quarter-series": 5, "brand-similar": 5, "brand-sector": 5, page: 5 };
  it("cuts a slow step off at the deadline and reports timed_out", async () => {
    const f = fakes({ shared: async k => { f.calls.push(`shared ${k}`); return k === "signals" ? hang() : {}; } });
    const t0 = Date.now();
    const r = await refreshRecords({ job: "wire", deadline: t0 + 300, deps: f.deps, estimates: tiny });
    expect(Date.now() - t0).toBeLessThan(450);
    expect(r.timed_out).toBe(true);
    // A cut-off step waits for the next sweep: it is named, and it is not an error (the run row stays ok).
    expect(r.cut).toContain("signals");
    expect(r.errors).toEqual([]);
    expect(sweepNote("wire", r)).toContain("1 cut off (signals)");
  });
  it("the same applies to a forced crawl finish", async () => {
    const f = fakes({ sector: () => hang() });
    const t0 = Date.now();
    const r = await refreshRecords({ job: "crawl-finish", deadline: t0 + 300, force: true, deps: f.deps, estimates: tiny });
    expect(Date.now() - t0).toBeLessThan(450);
    expect(r.timed_out).toBe(true);
    expect(f.calls).toContain("similar");
  });
  it("skips a step whose estimate does not fit, without starting it, and still runs the cheaper ones", async () => {
    let clock = 0;
    const f = fakes({ metas: async () => dueNotUrgent(0) });
    const r = await refreshRecords({ job: "wire", deadline: 2_000, now: () => clock, deps: f.deps, estimates: { ...tiny, "brand-sector": 10_000 } });
    expect(f.calls).not.toContain("sector");
    expect(f.calls).toContain("similar");
    expect(f.calls).toContain("page brands-index");
    expect(r.timed_out).toBe(true);
  });
  it("a step that was cut off is skipped up front next time (its estimate grows)", async () => {
    const f = fakes({ metas: async () => dueNotUrgent(), shared: async k => (k === "rebrands" ? new Promise(r => setTimeout(() => r({}), 1_000)) : {}) });
    await refreshRecords({ job: "wire", deadline: Date.now() + 200, deps: f.deps, estimates: tiny });
    const g = fakes({ metas: async () => dueNotUrgent() });
    const r = await refreshRecords({ job: "wire", deadline: Date.now() + 250, deps: g.deps, estimates: tiny });
    expect(g.calls).not.toContain("shared rebrands");
    expect(g.calls).toContain("shared moving-runs");
    expect(r.timed_out).toBe(true);
  });
  it("a throwing step is recorded and the sweep carries on", async () => {
    const f = fakes({ similar: async () => { throw new Error("boom"); } });
    const r = await refreshRecords({ job: "wire", deadline: Date.now() + 5_000, deps: f.deps, estimates: tiny });
    expect(r.errors.some(e => e.startsWith("brand-similar: boom"))).toBe(true);
    expect(f.calls).toContain("sector");
  });
});

describe("T2 · Part 0c: overdue page models go before the per-brand rows", () => {
  const tiny = { metas: 1, shared: 1, sites: 1, "brand-similar": 1, "brand-sector": 1, "page-keys": 1, page: 1, "card-chunk": 1 } as Record<string, number>;
  it("a page past its limit is rewritten even when the brand-sector step takes the rest of the pass", async () => {
    const now = Date.now(), old = new Date(now - 9 * 3_600_000).toISOString(), fresh = new Date(now - 60_000).toISOString();
    const metas = [{ key: "data-story:a", kind: "data-story", computed_at: old }, { key: "data-index", kind: "data-index", computed_at: fresh },
      ...["site-index", "signals", "rebrands", "moving-runs", "quarter-series", "front-tape", "front-cards", "front-leads", "front-first", "library"].map(k => ({ key: k, kind: k, computed_at: fresh }))];
    const f = fakes({ metas: async () => metas, pageKeys: async () => ["data-index", "data-story:a"], sector: () => hang() });
    const r = await refreshRecords({ job: "wire", deadline: Date.now() + 300, deps: f.deps, estimates: tiny });
    expect(f.calls.indexOf("page data-story:a")).toBeGreaterThan(-1);
    expect(f.calls.indexOf("page data-story:a")).toBeLessThan(f.calls.indexOf("similar"));
    expect(f.calls).not.toContain("page data-index"); // fresh and not due: still skipped
    expect(r.written).toContain("data-story:a");
  });
  it("orders overdue keys most overdue first and leaves keys within their limit out", async () => {
    const { overdueFirst } = await import("./refresh.server");
    const now = Date.parse("2026-11-23T03:00:00Z"), at = (h: number) => ({ computed_at: new Date(now - h * 3_600_000).toISOString() });
    const m: Record<string, { computed_at: string }> = { "data-story:a": at(7), digest: at(9), gallery: at(1) };
    expect(overdueFirst(["gallery", "data-story:a", "digest", "collections"], k => m[k], now)).toEqual(["collections", "digest", "data-story:a"]);
  });
});

describe("D1b · the sweep's queue: overdue first (D1c: most late first)", () => {
  it("puts every page past its limit before a shared input that is only due, most late first (cheapest first on a tie)", async () => {
    const { sweepOrder } = await import("./refresh.server");
    const H = 3_600_000;
    const order = sweepOrder([
      { what: "signals", brand: false, age: 20 * 60_000, limit: 3 * H, est: 2_000, due: true },
      { what: "data-index", brand: false, age: 13.6 * H, limit: 6 * H, est: 11_000, due: true },
      { what: "gallery:default", brand: false, age: 13.6 * H, limit: 6 * H, est: 2_000, due: true },
      { what: "rebrands", brand: false, age: 5.7 * H, limit: 3 * H, est: 6_000, due: true },
      { what: "brand-sector", brand: true, age: Infinity, limit: 48 * H, est: 15_000, due: true },
      { what: "moving-runs", brand: false, age: 5 * 60_000, limit: 6 * H, est: 500, due: false },
    ]).map(x => x.what);
    expect(order).toEqual(["gallery:default", "data-index", "rebrands", "brand-sector", "signals", "moving-runs"]);
  });
  it("among items inside their limit, the one closest to its limit goes first", async () => {
    const { sweepOrder } = await import("./refresh.server");
    const H = 3_600_000;
    const order = sweepOrder([
      { what: "collections", brand: false, age: 1 * H, limit: 6 * H, est: 100, due: true },
      { what: "site-index", brand: false, age: 2.5 * H, limit: 3 * H, est: 9_000, due: true },
    ]).map(x => x.what);
    expect(order).toEqual(["site-index", "collections"]);
  });
  it("the 07:01 pass: with every shared input due and seven pages overdue, the overdue pages are built before the due shared inputs", async () => {
    const now = Date.now(), old = new Date(now - 13.6 * 3_600_000).toISOString(), due = new Date(now - 20 * 60_000).toISOString();
    const pages = ["data-index", "data-story:a", "collections", "collection:x:1", "gallery:default", "digest:2026-W46"];
    const metas = [...pages.map(k => ({ key: k, kind: k.split(":")[0]!, computed_at: old })),
      ...["site-index", "signals", "rebrands", "moving-runs", "quarter-series", "front-tape", "front-cards", "front-leads", "front-first", "library"].map(k => ({ key: k, kind: k, computed_at: due }))];
    const f = fakes({ metas: async () => metas, pageKeys: async () => pages });
    const r = await refreshRecords({ job: "wire", deadline: Date.now() + 2_000, deps: f.deps, estimates: { metas: 1, "page-keys": 1, sites: 1, page: 1, "card-chunk": 1, "brand-similar": 1, "brand-sector": 1, "site-index": 1, signals: 1, rebrands: 1, "moving-runs": 1, "quarter-series": 1, "front-tape": 1, "front-cards": 1, "front-leads": 1, "front-first": 1, library: 1 } });
    const firstShared = Math.min(...f.calls.map((c, i) => (c.startsWith("shared ") ? i : Infinity)));
    for (const p of pages) expect(f.calls.indexOf(`page ${p}`)).toBeLessThan(firstShared);
    expect(r.overdue_tried).toEqual(expect.arrayContaining(pages));
  });
  it("counts bodies that only had their time moved apart from those rewritten", async () => {
    const f = fakes({ write: async rows => ({ written: rows.filter(r => r.key === "signals").map(r => r.key), retimed: rows.filter(r => r.key !== "signals").map(r => r.key) }) });
    const r = await refreshRecords({ job: "wire", deadline: Date.now() + 2_000, deps: f.deps, estimates: { metas: 1, "page-keys": 1, sites: 1, page: 1, "card-chunk": 1, "brand-similar": 1, "brand-sector": 1, "site-index": 1, signals: 1, rebrands: 1, "moving-runs": 1, "quarter-series": 1, "front-tape": 1, "front-cards": 1, "front-leads": 1, "front-first": 1, library: 1 } });
    expect(r.written).toEqual(["signals"]);
    expect(r.retimed).toContain("site-index");
    expect(r.retimed).not.toContain("signals");
  });
  it("the run note names the errors", async () => {
    const { sweepNote } = await import("./refresh.server");
    expect(sweepNote("wire", { written: ["a", "b"], retimed: ["c"], skipped: 3, timed_out: true, errors: ["rebrands: rebrands_incomplete"] })).toBe("wire · 2 written, 1 re-timed, 3 skipped, timed out, 1 error (rebrands: rebrands_incomplete)");
  });
});

describe("D1b · slow per-brand sets are rebuilt before they pass their limit", () => {
  it("a per-brand set at 40 h of 48 h goes before a shared input at 20 min of 3 h", async () => {
    const { sweepOrder } = await import("./refresh.server");
    const H = 3_600_000;
    const order = sweepOrder([
      { what: "signals", brand: false, age: 20 * 60_000, limit: 3 * H, est: 2_000, due: true },
      { what: "brand-sector", brand: true, age: 40 * H, limit: 48 * H, est: 12_000, due: true },
    ]).map(x => x.what);
    expect(order).toEqual(["brand-sector", "signals"]);
  });
});

describe("C1 · the story build's front page records", () => {
  it("writes the lead pictures as a third record after the tape and the cards", async () => {
    const { writeFrontRecords } = await import("./refresh.server");
    const keys: string[] = [];
    const out = await writeFrontRecords("stories", Date.now() + 10_000, {
      tape: async () => ({ lines: [] }), cards: async () => ({}), leads: async () => ({ "shift:css:starting_style:16": null }),
      write: async rows => { keys.push(...rows.map(r => r.key)); return rows.map(r => r.key); },
    });
    expect(keys).toEqual(["front-tape", "front-cards", "front-leads"]);
    expect(out).toEqual(keys);
  });
  it("C1b · writes the lead's announced picture fourth, after the lead pictures it is drawn from", async () => {
    const { writeFrontRecords } = await import("./refresh.server");
    const keys: string[] = [];
    await writeFrontRecords("stories", Date.now() + 10_000, {
      tape: async () => ({ lines: [] }), cards: async () => ({}), leads: async () => ({}), first: async () => ({ picture: null }),
      write: async rows => { keys.push(...rows.map(r => r.key)); return rows.map(r => r.key); },
    });
    expect(keys).toEqual(["front-tape", "front-cards", "front-leads", "front-first"]);
  });
  it("is a shared record with the front page's two-hour limit", async () => {
    const { SHARED, maxAgeOf } = await import("./records");
    expect("front-leads" in SHARED).toBe(true);
    expect(maxAgeOf("front-leads")).toBe(2 * 3600_000);
    expect(maxAgeOf("front-first")).toBe(2 * 3600_000);
  });
});
