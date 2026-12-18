// @vitest-environment node
// Roadmap 3 part 2 · the studies' shared input is the same through the old readers (paged stamps, chunked snaps and checks), through
// the database's functions, and from the stored inputs the sweep keeps; and every doubt reads the rows again.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredInput } from "../stories/build-inputs";
import type { RecordSources } from "../records/prints";

const fx = vi.hoisted(() => {
  const sites = Array.from({ length: 7 }, (_, i) => ({ domain: `b${i}.example`, name: `B${i}`, sector: i % 2 ? "software" : "fintech", active: i !== 6 }));
  // Captures interleaved across brands and sources, so id order is not brand order.
  const snaps = Array.from({ length: 2300 }, (_, k) => ({ id: 10 + k * 3, domain: sites[k % 7]!.domain, source: k % 3 ? "live" : "wayback", captured_at: new Date(Date.UTC(2026, 0, 1) + k * 3_600_000).toISOString().replace("Z", "+00:00"),
    sk: k % 5 ? { t: "div" } : null, palette: k % 4 ? [{ hex: "#112233", share: 0.6 }, { hex: "bad", share: 1 }, { hex: "#AABBCC", share: 0.25 }] : null }));
  const history = snaps.filter((_, k) => k % 2 === 0).reverse().map(s => ({ domain: s.domain, snapshot_id: s.id as number | null, captured_at: s.captured_at, source: s.source })).concat([{ domain: "b0.example", snapshot_id: null, captured_at: "x", source: "live" }]);
  const events = Array.from({ length: 1200 }, (_, k) => ({ id: k + 1, domain: sites[k % 7]!.domain, type: "palette", source: k % 2 ? "live" : "wayback", effective_at: k % 9 ? new Date(Date.UTC(2026, 2, 1) + k * 60_000).toISOString() : null, detected_at: k % 18 ? "2026-04-01T00:00:00Z" : null, snapshot_id: 10 + k * 3, prev_snapshot_id: k ? 7 + k * 3 : null, before: { a: 1 }, after: { a: 2 } }));
  return { sites, snaps, history, events, req: {} as Record<string, number>, broken: new Set<string>(), asked: [] as string[], limit: 1000 };
});
const hit = (t: string) => { fx.req[t] = (fx.req[t] ?? 0) + 1; };
vi.mock("../history.server", () => ({ panelHistoryRows: async () => { hit("history"); return fx.history; } }));
vi.mock("../real-runs", () => ({ readerRunId: async () => 7 }));
vi.mock("../read.server", () => ({ allCrops: async () => [{ domain: "b1.example" }] }));
vi.mock("../signals.server", () => ({ latestSignals: async () => ({ signals: [{ tier: "headline", key: "k", name: "K" }, { tier: "other", key: "o", name: "O" }] }) }));
vi.mock("../rebrands.server", () => ({ readerRebrands: async () => ({ rows: [{ id: "r1", domain: "b1.example", confirmed_at: "2026-05-01T00:00:00Z", source: "live", extra: 1 }] }) }));
vi.mock("../icons/read.server", () => ({ newestIconWeek: async () => [] }));
vi.mock("../carousel.server", () => ({ carouselSnapshots: async (_db: unknown, _ids: unknown, o: { fn?: boolean } = {}) => { fx.asked.push(`carousel:${!!o.fn}`); return new Set<number>(); } }));
vi.mock("../integrity.server", () => ({ PAGES_AT_ONCE: 4, latestChecks: async () => { fx.asked.push("checks:old"); return new Map(); }, checksNow: async () => { fx.asked.push("checks:fn"); if (fx.broken.has("checks")) throw new Error("down"); return { base: new Map(), marks: new Map(), newest: new Map() }; }, appliedChecks: () => new Map() }));

/** A stand-in for the public client: the three tables and two functions the load asks itself. */
const db = {
  from: (table: string) => {
    let rows: Record<string, unknown>[] = table === "library_sites" ? fx.sites.map(({ domain, name, sector, active }) => ({ domain, name, sector, active })) : table === "library_events" ? fx.events : [];
    const q = {
      select: (cols: string) => { if (table === "library_snapshots") rows = cols.startsWith("id,sk") ? fx.snaps.map(s => ({ id: s.id, sk: s.sk, palette: s.palette })) : fx.snaps.map(s => ({ domain: s.domain, captured_at: s.captured_at, source: s.source })); return q; },
      eq: () => q, order: () => q,
      in: (col: string, v: unknown[]) => { if (col === "id") { const want = new Set(v); rows = rows.filter(r => want.has(r["id"])); } return q; },
      range: (f: number, t: number) => { hit(table); return Promise.resolve({ data: rows.slice(f, t + 1), error: null }); },
      then: (ok: (r: { data: unknown[]; error: null }) => unknown) => { hit(table); return Promise.resolve({ data: rows, error: null }).then(ok); },
    };
    return q;
  },
  rpc: (name: string, a: { p_domain?: string; p_source?: string; p_limit?: number; p_ids?: number[] }) => {
    hit(`rpc:${name}`);
    if (fx.broken.has(name)) return Promise.resolve({ data: null, error: { message: "down" } });
    if (name === "study_capture_stamps") {
      const by = new Map<string, { domain: string; source: string; ids: number[]; ats: string[] }>();
      for (const s of fx.snaps) { const k = `${s.domain}|${s.source}`, g = by.get(k) ?? { domain: s.domain, source: s.source, ids: [], ats: [] }; g.ids.push(s.id); g.ats.push(s.captured_at); by.set(k, g); }
      const after = (g: { domain: string; source: string }) => g.domain > a.p_domain! || (g.domain === a.p_domain && g.source > a.p_source!);
      return Promise.resolve({ data: [...by.values()].sort((x, y) => x.domain.localeCompare(y.domain) || x.source.localeCompare(y.source)).filter(after).slice(0, Math.min(a.p_limit ?? 1000, fx.limit)), error: null });
    }
    const want = new Set(a.p_ids);
    return Promise.resolve({ data: fx.snaps.filter(s => want.has(s.id)).map(s => ({ id: s.id, skeleton: s.sk != null, palette: s.palette })), error: null });
  },
} as never;
const sources: RecordSources = { writes: { library_events: 5, change_checks: 6, library_event_marks: 7, library_snapshots: 8 }, newest: { library_snapshots: 99 }, sites: "s1" };
function store(src: RecordSources | null = sources) {
  const kept = new Map<string, StoredInput>(), saved: string[] = [];
  return { kept, saved, st: { sources: async () => src, read: async () => new Map(kept), save: async (key: string, print: unknown, value: unknown) => { kept.set(key, JSON.parse(JSON.stringify({ print, value }))); saved.push(key); return true; } } };
}
// The snaps are compared in id order: the old reader gave them in 150-id chunks in whatever order the database answered each chunk, the
// function in 1,000-id chunks in id order, and every consumer indexes them by id (series.ts `snapIndex`, the gallery's set).
const strip = <I extends { now: number; snaps: { id: number }[] }>(i: I) => { const { now: _now, ...rest } = i; return { ...rest, snaps: [...i.snaps].sort((a, b) => a.id - b.id) }; };
const raw: { last?: unknown } = {};
const load = async (o: import("./data.server").LoadOptions) => { fx.req = {}; fx.asked = []; const v = await (await import("./data.server")).loadDataInput({ db, ...o }); raw.last = { ...v, now: 0 }; return { v: strip(v), req: { ...fx.req }, asked: [...fx.asked] }; };
beforeEach(() => { fx.broken.clear(); fx.limit = 1000; });

describe("the studies' shared input", () => {
  it("is the same through the old readers, the functions, and the stored inputs", async () => {
    const old = await load({ plain: true });
    expect(old.v.captures.length).toBe(2300);
    expect(old.v.snaps.length).toBe(1150);
    expect(old.v.events.length).toBeGreaterThan(100);
    expect(old.req).toEqual({ library_sites: 1, history: 1, library_events: 2, library_snapshots: 3 + 8 }); // 3 pages of stamps, 8 chunks of 150 snaps
    expect(old.asked).toEqual(["carousel:false", "checks:old"]);
    const reader = await load({});
    expect(reader.v).toEqual(old.v);
    expect(reader.req).toEqual({ library_sites: 1, history: 1, library_events: 2, "rpc:study_capture_stamps": 1, "rpc:study_snaps_v2": 2 });
    expect(reader.asked).toEqual(["carousel:true", "checks:fn"]);
    const s = store();
    const first = await load({ store: s.st });
    expect(first.v).toEqual(old.v);
    expect(s.saved.sort()).toEqual(["study:snaps", "study:stamps", "study:truth"]);
    const firstRaw = JSON.stringify(raw.last);
    const again = await load({ store: s.st });
    expect(again.v).toEqual(old.v);
    expect(JSON.stringify(raw.last)).toBe(firstRaw); // stored or read: the same rows in the same order with the same keys
    expect(JSON.stringify({ ...again.v, snaps: 0 })).toBe(JSON.stringify({ ...old.v, snaps: 0 })); // and everything but the snaps as the old readers gave it
    expect(again.req).toEqual({ library_sites: 1, history: 1 });
    expect(again.asked).toEqual([]);
    expect(s.saved.length).toBe(3); // nothing saved again
  });
  it("rebuilds the stamps in id order from the function's groups, and refuses malformed groups", async () => {
    const old = await load({ plain: true });
    expect((await load({})).req["rpc:study_capture_stamps"]).toBe(1); // 14 groups: one page
    const { stampsOf } = await import("./data.server");
    expect(stampsOf([["b.example", "live", [5, 9], ["t5", "t9"]], ["a.example", "wayback", [7], ["t7"]]])).toEqual([{ domain: "b.example", captured_at: "t5", source: "live" }, { domain: "a.example", captured_at: "t7", source: "wayback" }, { domain: "b.example", captured_at: "t9", source: "live" }]);
    for (const bad of [null, {}, [["a", "live", [1], []]], [["a", "live", [1], [2]]], [["a", 1, [1], ["t"]]], [[1]]]) expect(stampsOf(bad)).toBeNull();
    expect(old.v.captures[0]).toEqual({ domain: "b0.example", at: fx.snaps[0]!.captured_at, source: "wayback" });
  });
  it("reads the rows again on any doubt: no sources, another print, a malformed value, other ids, no store", async () => {
    const old = await load({ plain: true });
    const reads = (r: { req: Record<string, number> }) => [r.req["library_events"] ?? 0, r.req["rpc:study_capture_stamps"] ?? 0, r.req["rpc:study_snaps_v2"] ?? 0];
    // No sources: nothing reused, nothing saved.
    const none = store(null);
    expect(reads(await load({ store: none.st }))).toEqual([2, 1, 2]);
    expect(none.saved).toEqual([]);
    // No brand list print: the changes are neither reused nor saved; the other two are.
    const noSites = store({ ...sources, sites: null });
    await load({ store: noSites.st });
    expect(noSites.saved.sort()).toEqual(["study:snaps", "study:stamps"]);
    const s = store();
    await load({ store: s.st });
    // A table moved (a smaller count too): that input is read again and saved again.
    for (const writes of [{ ...sources.writes, library_snapshots: 9 }, { ...sources.writes, library_snapshots: 1 }]) {
      const moved = { ...s.st, sources: async () => ({ ...sources, writes }) };
      s.saved.length = 0;
      const r = await load({ store: moved });
      expect(r.v).toEqual(old.v);
      expect(reads(r)).toEqual([2, 1, 2]);
      expect(s.saved.sort()).toEqual(["study:snaps", "study:stamps", "study:truth"]);
      await load({ store: s.st }); // back to the first print
    }
    const events = { ...s.st, sources: async () => ({ ...sources, writes: { ...sources.writes, change_checks: 60 } }) };
    expect(reads(await load({ store: events }))).toEqual([2, 0, 0]);
    expect(reads(await load({ store: { ...s.st, sources: async () => ({ ...sources, sites: "s2" }) } }))).toEqual([2, 0, 0]);
    await load({ store: s.st });
    // Malformed values.
    const good = new Map(s.kept);
    for (const [key, value, want] of [["study:truth", [{ id: "1" }], [2, 0, 0]], ["study:truth", { rows: [] }, [2, 0, 0]], ["study:stamps", [["a", "live", [1], []]], [0, 1, 0]], ["study:snaps", { ids: [1], rows: [] }, [0, 0, 2]], ["study:snaps", { ...(good.get("study:snaps")!.value as object), rows: [[1, 2, []]] }, [0, 0, 2]], ["study:stamps", null, [0, 1, 0]]] as const) {
      s.kept.clear(); for (const [k, v] of good) s.kept.set(k, v);
      s.kept.set(key, { print: good.get(key)!.print, value });
      const r = await load({ store: s.st });
      expect([key, r.v]).toEqual([key, old.v]);
      expect([key, value, reads(r)]).toEqual([key, value, want]);
    }
    const { snapsStored, snapsKept, truthStored } = await import("./data.server");
    const kept = snapsKept([3, 1], [{ id: 1, skeleton: true, palette: [{ hex: "#000000", share: 0.5 }] }, { id: 3, skeleton: false, palette: [] }]);
    expect(snapsStored(kept, [3, 1])).toEqual([{ id: 1, skeleton: true, palette: [{ hex: "#000000", share: 0.5 }] }, { id: 3, skeleton: false, palette: [] }]);
    expect(snapsStored(kept, [1, 3])).toBeNull();
    expect(snapsStored(kept, [3, 1, 4])).toBeNull();
    expect(truthStored([{ id: 1, domain: "a", type: "t", source: "live", at: "x", snapshot_id: null }])).toHaveLength(1);
    expect(truthStored([{ id: 1, domain: "a", type: "t", source: "live" }])).toBeNull();
  });
  it("a function that fails falls back to the old reader with the same answer, and that answer's stamps are not stored", async () => {
    const old = await load({ plain: true });
    fx.broken.add("study_capture_stamps"); fx.broken.add("study_snaps_v2"); fx.broken.add("study_snaps"); fx.broken.add("checks");
    const s = store(), r = await load({ store: s.st });
    expect(r.v).toEqual(old.v);
    expect(r.req["library_snapshots"]).toBe(11);
    expect(r.asked).toEqual(["carousel:true", "checks:fn", "checks:old"]);
    expect(s.saved).not.toContain("study:stamps");
    expect([r.req["rpc:study_snaps_v2"], r.req["rpc:study_snaps"]].every(n => (n ?? 0) > 0)).toBe(true); // both asked, both failed
    // Turn 5 · only the `_v2` function fails: the first version answers and the chunked reads are not made.
    fx.broken.clear(); fx.broken.add("study_snaps_v2");
    const first = await load({});
    expect(first.v).toEqual(old.v);
    expect(first.req["rpc:study_snaps"]).toBe(2);
    expect(first.req["library_snapshots"]).toBeUndefined();
  });
  it("a reader's page never opens the store; only a load started inside the sweep's call does", async () => {
    const m = await import("./data.server"), s = store();
    let opened = 0;
    const st = { ...s.st, read: async () => { opened++; return new Map<string, StoredInput>(); } };
    await m.loadDataInput({ db });
    expect(opened).toBe(0);
    await m.withStudyStore(st, () => m.loadDataInput({ db, store: st }));
    expect(opened).toBe(1);
  });
  // Roadmap 3 turn 4 · a part too large for one row is stored in pieces and read back only as a whole set with today's print.
  it("stores a part larger than one row in pieces, and loads it again without asking the database for it", async () => {
    const old = await load({ plain: true }), s = store(), maxBytes = 20_000;
    const first = await load({ store: s.st, maxBytes });
    expect(first.v).toEqual(old.v);
    const pieces = s.saved.filter(k => /^study:snaps:\d+$/.test(k));
    expect(pieces.length).toBeGreaterThan(2);
    expect(s.saved.at(-1) === "study:snaps" || s.saved.indexOf("study:snaps") > s.saved.indexOf(pieces.at(-1)!)).toBe(true); // the head after its pieces
    expect(s.kept.get("study:snaps")!.value).toEqual({ $pieces: pieces.length });
    const again = await load({ store: s.st, maxBytes });
    expect(again.v).toEqual(old.v);
    expect(again.req["rpc:study_snaps_v2"]).toBeUndefined(); // the finish row's input.reqs.snaps: 0
    expect(again.req).toEqual({ library_sites: 1, history: 1 });
    const reads = async () => (await load({ store: s.st, maxBytes })).req["rpc:study_snaps_v2"] ?? 0;
    const good = new Map(s.kept), back = () => { s.kept.clear(); for (const [k, v] of good) s.kept.set(k, v); };
    // One piece missing; one piece with another print; a head naming more pieces than there are: read again, same answer.
    s.kept.delete("study:snaps:1"); expect(await reads()).toBe(2); back();
    s.kept.set("study:snaps:1", { print: { v: 1, src: { library_snapshots: [7, 99] } }, value: good.get("study:snaps:1")!.value }); expect(await reads()).toBe(2); back();
    s.kept.set("study:snaps", { print: good.get("study:snaps")!.print, value: { $pieces: pieces.length + 1 } }); expect(await reads()).toBe(2); back();
    expect(await reads()).toBe(0);
    // The part shrank to one row: the head is the value itself, and the old pieces left behind are not read as current.
    s.saved.length = 0;
    const moved = { ...s.st, sources: async () => ({ ...sources, writes: { ...sources.writes, library_snapshots: 9 } }) };
    expect((await load({ store: moved })).v).toEqual(old.v);
    expect(s.saved).toContain("study:snaps");
    expect(s.saved.some(k => /^study:snaps:\d+$/.test(k))).toBe(false);
    expect(s.kept.has("study:snaps:0")).toBe(true); // left over, with the earlier print
    const after = await load({ store: moved });
    expect(after.v).toEqual(old.v);
    expect(after.req["rpc:study_snaps_v2"]).toBeUndefined();
  });
  it("cuts a 2.5 MB value into rows under the limit and puts it together only from a whole set with one print", async () => {
    const { inPieces, pieceKey, piecesHead, storedWhole, inputPrint, PIECES_MAX } = await import("../stories/build-inputs");
    const { snapsKept, snapsStored, STORED_MAX_BYTES } = await import("./data.server");
    const ids = Array.from({ length: 22_000 }, (_, k) => k + 1);
    const value = snapsKept(ids, ids.map(id => ({ id, skeleton: id % 3 > 0, palette: Array.from({ length: 6 }, (_, c) => ({ hex: `#${(id * 7 + c).toString(16).padStart(6, "0")}`, share: 0.123456 + c / 100 })) })));
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
    expect(bytes).toBeGreaterThan(2_500_000);
    const parts = inPieces(value, STORED_MAX_BYTES)!;
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThanOrEqual(STORED_MAX_BYTES);
    const print = inputPrint("study:snaps", sources)!, other = inputPrint("study:snaps", { ...sources, writes: { ...sources.writes, library_snapshots: 9 } })!;
    const rows = new Map<string, StoredInput>([["study:snaps", { print, value: piecesHead(parts.length) }], ...parts.map((p, n) => [pieceKey("study:snaps", n), { print, value: p }] as [string, StoredInput])]);
    expect(snapsStored(storedWhole("study:snaps", rows, print), ids)).toHaveLength(22_000);
    expect(storedWhole("study:snaps", rows, print)).toEqual(value);
    expect(storedWhole("study:snaps", rows, other)).toBeUndefined();
    const missing = new Map(rows); missing.delete(pieceKey("study:snaps", 1));
    expect(storedWhole("study:snaps", missing, print)).toBeUndefined();
    const mixed = new Map(rows); mixed.set(pieceKey("study:snaps", 0), { print: other, value: parts[0] });
    expect(storedWhole("study:snaps", mixed, print)).toBeUndefined();
    const extra = new Map(rows); extra.set(pieceKey("study:snaps", parts.length), { print, value: "]]]" }); // a row left by a larger value
    expect(storedWhole("study:snaps", extra, print)).toEqual(value);
    expect(inPieces("x".repeat(1000), 20)).toBeNull(); // more than PIECES_MAX rows: not stored
    expect(PIECES_MAX).toBe(24);
  });
});
