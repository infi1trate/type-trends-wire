// Story build room · timings, the room a build needs, the build's turn in the follow-ups pass, and the cheaper load giving the same input.
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILD_NEED_FLOOR_MS, BUILD_NEED_MARGIN_MS, bestRoomMs, buildCoreMs, buildNeedMs, cappedNeedMs, newTiming, roomFor, timed, timingDetail } from "./build-timing";
import { bounded, desktopOf, pagesSideBySide } from "./load-plan";
import { BUILD_ROOM_MS, PASS_END_MS, URGENT_SWEEP_MS, buildOwed, stepOrder, sweepLimitMs } from "../jobs/wire-followups";
import golden from "./golden/__fixtures__/golden.json";
import { goldenInput, runGolden } from "./golden/run";

afterEach(() => { vi.resetModules(); vi.doUnmock("../jobs/runs.server"); });

describe("timings: the finish row says where the time went", () => {
  it("parts of one phase side by side count once; finished phases are kept and an open phase is named on a time-out", async () => {
    let now = 0; const t = newTiming(() => now);
    let release!: () => void; const open = new Promise<void>(r => { release = r; });
    const a = timed(t, "wire", async () => { now += 300; }), b = timed(t, "wire", async () => { now += 200; });
    await Promise.all([a, b]);
    expect(t.ms.wire).toBe(500);
    const stuck = timed(t, "checks", () => open);
    now = 4_000;
    expect(timingDetail(t, 0, now)).toEqual({ wire: 500, total: 4_000, in: "checks" });
    release(); await stuck;
    expect(timingDetail(t, 0, now)).toEqual({ wire: 500, checks: 3_500, total: 4_000 });
  });
});

describe("the room a full build needs", () => {
  it("is the slowest of the last five builds' core plus a margin, never under the floor; cut-off builds do not count", () => {
    expect(buildNeedMs([])).toBe(BUILD_NEED_FLOOR_MS);
    expect(buildCoreMs({ total: 11_000, writer: 3_000, sheets: 1_000 })).toBe(7_000);
    expect(buildCoreMs({ total: 11_000, in: "checks" })).toBeNull();
    expect(buildNeedMs([{ total: 7_000 }, { total: 9_000 }, { total: 30_000, in: "checks" }])).toBe(9_000 + BUILD_NEED_MARGIN_MS);
    expect(buildNeedMs([{ total: 5_000 }, { total: 5_000 }, { total: 5_000 }, { total: 5_000 }, { total: 5_000 }, { total: 20_000 }])).toBe(BUILD_NEED_FLOOR_MS);
    expect(roomFor(9_999, 10_000)).toBe(false);
  });
  it("the need is capped at the room a build gets when it goes first, so one slow build cannot stop every build after it", () => {
    // 30 Nov 5:31 pm ET: total 15,150 less writer 922 and sheets 286, plus the margin = 15,942 needed; a build going first had 15.5–15.6 s.
    const need = buildNeedMs([{ total: 15_150, writer: 922, sheets: 286 }, { total: 11_439, writer: 929, sheets: 337 }]);
    expect(need).toBe(15_942);
    expect(roomFor(15_618, need)).toBe(false);                       // what happened on every slot for sixteen hours
    expect(bestRoomMs(27_000)).toBe(14_500);
    expect(cappedNeedMs(need, 27_000)).toBe(14_500);
    expect(roomFor(15_480, cappedNeedMs(need, 27_000))).toBe(true);  // the build that goes first starts
    expect(roomFor(5_400, cappedNeedMs(need, 27_000))).toBe(false);  // the build after a sweep still waits its turn
    expect(cappedNeedMs(9_000, 27_000)).toBe(9_000);                 // an ordinary need is not touched
    expect(roomFor(10_000, 10_000)).toBe(true);
  });
});

describe("the build keeps its turn", () => {
  const sweepSlot = Date.parse("2026-11-30T14:16:00Z"), buildSlot = Date.parse("2026-11-30T14:31:00Z");
  it("an owed build goes first whatever the slot and whether a sweep is urgent; a hold still puts the sweep first", () => {
    expect(stepOrder(sweepSlot, false, false, true)).toEqual(["story build", "records sweep"]);
    expect(stepOrder(buildSlot, false, true, true)).toEqual(["story build", "records sweep"]);
    expect(stepOrder(sweepSlot, true, false, true)).toEqual(["records sweep", "story build"]);
    expect(stepOrder(buildSlot, false, true)).toEqual(["records sweep", "story build"]);
  });
  it("a time-out or a not-run row makes the build owed; an ordinary finish does not", () => {
    expect(buildOwed({ detail: { owed: true, not_run: true } })).toBe(true);
    expect(buildOwed({ detail: { full: true, ms: { total: 6_000 } } })).toBe(false);
    expect(buildOwed(null)).toBe(false);
  });
  it("an urgent sweep never goes first two slots running while a build is owed", () => {
    // Every slot has an urgent sweep; a build that goes second never has room (it is recorded not run, so owed).
    let owed = false, prevUrgentFirst = false;
    for (let i = 0; i < 8; i++) {
      const first: string = stepOrder(sweepSlot + i * 15 * 60_000, false, true, owed)[0]!;
      const urgentFirst: boolean = first === "records sweep";
      expect(prevUrgentFirst && urgentFirst && owed).toBe(false);
      owed = urgentFirst; prevUrgentFirst = urgentFirst;
    }
  });
  it("the sweep keeps its turn in every order (room in ms from the pass start)", () => {
    // Build first: the sweep has what the build leaves before the pass end (at least PASS_END − BUILD_ROOM when the build keeps its room).
    expect(sweepLimitMs(0, BUILD_ROOM_MS, false)).toBe(PASS_END_MS - BUILD_ROOM_MS);
    // Sweep first: it leaves the build its room; urgent first: its own 20 s.
    expect(sweepLimitMs(0, 1_000, true)).toBe(PASS_END_MS - BUILD_ROOM_MS - 1_000);
    expect(sweepLimitMs(0, 1_000, true, BUILD_ROOM_MS, true)).toBe(URGENT_SWEEP_MS);
  });
  it("the pass reads the newest build row and puts an owed build first in a sweep slot with an urgent sweep", async () => {
    const rows: string[] = [];
    vi.doMock("../jobs/runs.server", () => ({ startRun: async (_j: string, o: { note: string }) => { rows.push(`start:${o.note}`); return { id: 9, slotTaken: false, finish: async () => undefined }; } }));
    const { runWireFollowups } = await import("../jobs/wire-followups.server");
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "gte", "order", "in"]) q[k] = () => q;
    q["limit"] = async () => ({ data: [] });
    const r = await runWireFollowups({ from: () => q } as never, { now: () => sweepSlot, deps: {
      lastBuild: async () => ({ detail: { owed: true } }), urgent: async () => ({ keys: ["signals"], metas: null }),
      build: async () => { rows.push("build"); return "wire · 0 new"; }, sweep: async () => { rows.push("sweep"); return { written: [], skipped: 0, timed_out: false, errors: [] }; } } });
    expect(r.first).toBe("story build");
    expect(rows).toEqual(["start:story build, records sweep (build owed) (urgent: signals)", "build", "sweep"]);
  });
});

describe("the cheaper load gives the same input", () => {
  it("one every-viewport read filtered to desktop is exactly the desktop read, in order (golden fixture)", () => {
    const desktop = golden.events as { id: number; viewport?: string | null }[];
    const all = desktop.flatMap(e => [e, { ...e, id: e.id + 0.5, viewport: "mobile" }, { ...e, id: e.id + 0.25, viewport: null }]).sort((a, b) => a.id - b.id);
    expect(desktopOf(all)).toEqual(desktop);
    expect(desktopOf(all).map(e => e.id)).toEqual(desktop.map(e => e.id));
  });
  it("pages read side by side come back as the one-by-one read did, stopping at the first short page", async () => {
    const rows = Array.from({ length: 1_234 }, (_, i) => i);
    const calls: number[] = [];
    const f = async (from: number, to: number) => { calls.push(from); return { data: rows.slice(from, to + 1), error: null }; };
    expect(await pagesSideBySide(f, 500)).toEqual(rows);
    expect(await pagesSideBySide(async (a, b) => ({ data: rows.slice(0, 1_000).slice(a, b + 1), error: null }), 500)).toEqual(rows.slice(0, 1_000));
    await expect(pagesSideBySide(async () => ({ data: null, error: new Error("x") }))).rejects.toThrow("x");
    expect(await bounded([3, 1, 2], 2, async x => x * 2)).toEqual([6, 2, 4]);
  });
  it("the review sheets get the build's time up to 1.5 s before the write deadline (not 15 s, which left them none at 566 brands)", async () => {
    const { runBuild, SHEETS_END_MS } = await import("./build.server");
    const now = Date.parse(goldenInput().now);
    let got: number | null = null;
    const deps = { load: async () => goldenInput(), existing: async () => [], insert: async (r: unknown[]) => r.length, sheets: async (_r: unknown, deadline: number) => { got = deadline; return 0; } };
    await runBuild(deps as never, { now: () => now, writeDeadline: now + 19_000 });
    expect(SHEETS_END_MS).toBe(1_500);
    expect(got).toBe(now + 19_000 - SHEETS_END_MS);
  });
  it("a build over the golden fixture plans the same stories with the timings recorded, and the timings name its phases", async () => {
    const { runBuild } = await import("./build.server");
    const deps = { load: async () => goldenInput(), existing: async () => [], insert: async (r: unknown[]) => r.length };
    const t = newTiming();
    const timed_ = await runBuild(deps, { timing: t, now: () => Date.parse(goldenInput().now) });
    const plain = await runBuild(deps, { now: () => Date.parse(goldenInput().now) });
    expect(JSON.stringify(timed_.plan)).toBe(JSON.stringify(plain.plan));
    expect(timed_.plan?.map(p => p.id)).toEqual(runGolden().plan.map(p => p.id));
    expect(Object.keys(t.ms)).toEqual(expect.arrayContaining(["load", "candidates", "store"]));
  });
});
