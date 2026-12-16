// Roadmap 3 part 2 · the stored-pages sweep counts its requests: on by argument only, carried by the call (never process-wide), per
// step beside `took`, and per part of the studies' shared input.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countedPart, meterDetail, meterInScope, newRequestMeter, supabaseAnon, withMeter } from "../mcp/supabase";
import { refreshRecords, resetStepEstimates, slowLine, SLOW_STEP_MS, type RefreshDeps } from "./refresh.server";

vi.mock("./store.server", () => ({ recordMetas: async () => { throw new Error("real store must not be used"); } }));

let sent: string[] = [], hold: Promise<void> | null = null;
beforeEach(() => {
  sent = []; hold = null; resetStepEstimates();
  vi.stubEnv("SUPABASE_URL", "https://db.test"); vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal("fetch", async (input: unknown) => { sent.push(String(input)); if (hold) await hold; return new Response("[]", { status: 200, headers: { "content-type": "application/json" } }); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const read = async (table: string, times = 1) => { for (let i = 0; i < times; i++) await supabaseAnon().from(table as "library_sites").select("domain"); };

describe("a meter carried by the call", () => {
  it("counts a plain client's requests inside the scope and none outside it", async () => {
    const m = newRequestMeter();
    await read("library_sites");
    await withMeter(m, () => read("library_events", 3));
    await read("library_sites");
    expect(sent).toHaveLength(5);
    expect(m.requests).toBe(3);
    expect(m.by).toEqual({ library_events: 3 });
    expect(meterInScope()).toBeUndefined();
  });
  it("does not count a reader's request made on the same server while the counted call is still out", async () => {
    let open!: () => void; hold = new Promise<void>(r => { open = r; });
    const m = newRequestMeter(), counted = withMeter(m, () => read("library_events", 2));
    const reader = read("stories"); // another call, outside the scope, while the first request of the counted call waits
    open(); await Promise.all([counted, reader]);
    expect(sent.filter(u => u.includes("/stories"))).toHaveLength(1);
    expect(m.requests).toBe(2);
    expect(m.by["stories"]).toBeUndefined();
  });
  it("a client given its own meter keeps to it inside a scope", async () => {
    const scope = newRequestMeter(), own = newRequestMeter();
    await withMeter(scope, async () => { await supabaseAnon({ meter: own }).from("library_sites").select("domain"); });
    expect([scope.requests, own.requests]).toEqual([0, 1]);
  });
  it("names the finish-row numbers for the sweep", () => {
    const m = newRequestMeter(); m.requests = 7; m.most = 4; m.by = { library_sites: 7 }; m.ms = { library_sites: 812.6 };
    expect(meterDetail(m, "sweep")).toEqual({ sweep_requests: 7, sweep_most_at_once: 4, all_req_library_sites: 7, req_ms_library_sites: 813 });
    expect(meterDetail(m)).toMatchObject({ build_requests: 7, build_most_at_once: 4 });
  });
});

describe("parts of a counted load", () => {
  it("gives each part its requests and ms, and the whole to the meter in scope", async () => {
    const m = newRequestMeter(), into = { reqs: {} as Record<string, number>, req_ms: {} as Record<string, number> };
    await withMeter(m, () => Promise.all([countedPart("history", into, () => read("library_site_history_rows", 2)), countedPart("stamps", into, () => read("library_snapshots", 3)), read("library_sites")]));
    expect(into.reqs).toEqual({ history: 2, stamps: 3 });
    expect(Object.keys(into.req_ms).sort()).toEqual(["history", "stamps"]);
    expect(m.requests).toBe(6);
  });
  it("counts nothing, and still runs the part, when no meter is in scope", async () => {
    const into = { reqs: {} as Record<string, number>, req_ms: {} as Record<string, number> };
    await countedPart("history", into, () => read("library_site_history_rows", 2));
    expect(sent).toHaveLength(2);
    expect(into).toEqual({ reqs: {}, req_ms: {} });
  });
});

describe("the sweep's counts", () => {
  const at = Date.parse("2026-12-15T14:00:00Z");
  const deps = (): Partial<RefreshDeps> => ({
    metas: async () => [], checks: async () => new Map(), signalsChanged: async () => null,
    write: async rows => rows.map(r => r.key),
    card: async () => ({}), sites: async () => { await read("library_sites"); return []; },
    shared: async k => { await read("library_sites", k === "signals" ? 4 : k === "library" ? 2 : 0); return {}; },
    similar: async () => [], sector: async () => [], pageKeys: async () => ["brands-index"],
    page: async () => { await read("library_snapshots", 3); return {}; },
  });
  it("stores each finished step's requests beside its time, and the pass's total on the meter", async () => {
    const m = newRequestMeter();
    const r = await withMeter(m, () => refreshRecords({ job: "t", deadline: at + 60_000, now: () => at, deps: deps(), meter: m }));
    expect(r.reqs).toMatchObject({ signals: 4, library: 2, rebrands: 0, "brands-index": 3, sites: 1 });
    expect(Object.keys(r.reqs ?? {}).sort()).toEqual(Object.keys(r.took ?? {}).sort());
    expect(m.requests).toBe(4 + 2 + 3 + 1);
    expect(m.by).toEqual({ library_sites: 7, library_snapshots: 3 });
  });
  it("hands twelve brands at a time to the chunk reader; a brand it could not make and a chunk it failed go through the brand's own reads", async () => {
    const m = newRequestMeter(), d = deps(), names = Array.from({ length: 14 }, (_, i) => `b${String(i).padStart(2, "0")}.com`), sites = names.map(domain => ({ domain, sector: "software", last_snapshot_at: null }));
    const chunks: string[][] = [], own: string[] = [];
    const r = await withMeter(m, () => refreshRecords({ job: "t", deadline: at + 600_000, now: () => at, meter: m, deps: { ...d, sites: async () => sites,
      cardChunk: async ds => { chunks.push(ds); if (ds.length < 12) throw new Error("chunk read failed"); return ds.map(x => (x === "b03.com" ? undefined : x === "b05.com" ? null : { chunk: x })); },
      card: async x => { own.push(x); if (x === "b13.com") throw new Error("no card"); return { own: x }; } } }));
    expect(chunks.map(c => c.length)).toEqual([12, 2]);
    expect(own.sort()).toEqual(["b03.com", "b12.com", "b13.com"]);
    expect(r.errors).toEqual(["card b13.com: no card"]); // one brand loses only its own card
    expect(names.filter(x => r.written.includes(`brand-card:${x}`))).toEqual(names.filter(x => x !== "b13.com")); // an inactive brand's null is written as before
    expect(r.cards?.chunks).toBe(2);
  });
  it("adds up every brand-card chunk of the pass, and gives a slow step a line saying where its requests went", async () => {
    const m = newRequestMeter(); let clock = at;
    const d = deps(), sites = ["a.com", "b.com", "c.com", "d.com", "e.com"].map(domain => ({ domain, sector: "software", last_snapshot_at: null }));
    const r = await withMeter(m, () => refreshRecords({ job: "t", deadline: at + 600_000, now: () => clock, meter: m, deps: { ...d,
      sites: async () => sites, card: async () => { await read("library_snapshots", 2); clock += 100; return {}; },
      page: async () => { await read("library_snapshots", 3); await read("library_tags"); clock += SLOW_STEP_MS; return {}; } } }));
    expect(r.cards).toEqual({ chunks: 2, ms: 500, reqs: 10 }); // five brands, four to a chunk
    expect(r.reqs!["card-chunk"]).toBe(2); // the last chunk only, as before
    expect(r.slow).toEqual({ "brands-index": expect.stringMatching(/^2000 ms: 4 req, \d at once; library_(snapshots 3×|tags 1×) \d+, library_(snapshots 3×|tags 1×) \d+$/) });
  });
  it("writes a step's requests as one line: count, most at once, the three targets with the most time", () => {
    expect(slowLine({ requests: 9, most: 7, by: { a: 4, b: 3, c: 1, d: 1 }, ms: { a: 120.4, b: 900, c: 5, d: 30 } })).toBe("9 req, 7 at once; b 3× 900, a 4× 120, d 1× 30");
    expect(slowLine({ requests: 0, most: 0, by: {}, ms: {} })).toBe("0 req, 0 at once");
  });
  it("counts nothing by default", async () => {
    const r = await refreshRecords({ job: "t", deadline: at + 60_000, now: () => at, deps: deps() });
    expect(r.reqs).toBeUndefined();
    expect(r.written).toContain("signals");
  });
});
