// Story build · after-store parts: a settled build that stored nothing skips each part; a build with work runs each part as before.
import { describe, expect, it } from "vitest";
import { AFTER_PARTS, AFTER_SETTLED_MS, afterMarkOf, afterPlan, afterSettled, type AfterMark, numbersDue, writerRoom } from "./after-store";
import { goldenInput } from "./golden/run";
import { historyRowsSliced, sliceBounds } from "../history.server";

const print = { events: 10, wire: 5, runs: 3, stories: "2026-11-30T00:00:00Z", edits: 7 };
const mark: AfterMark = { at: "2026-11-30T18:00:00.000Z", print, pitch: 4, wire_drops: "x" };
const now = Date.parse("2026-11-30T19:00:00Z");

describe("after-store settle", () => {
  it("is settled only when events, runs, stories, edits and the newest pitch are unchanged, under two hours", () => {
    expect(afterSettled(mark, { ...print, wire: 9 }, 4, now)).toBe(true);
    for (const k of ["events", "runs", "edits"] as const) expect(afterSettled(mark, { ...print, [k]: 99 }, 4, now)).toBe(false);
    expect(afterSettled(mark, { ...print, stories: "2026-11-30T18:30:00Z" }, 4, now)).toBe(false);
    expect(afterSettled(mark, print, 5, now)).toBe(false);
    expect(afterSettled(mark, print, null, now)).toBe(false);
    expect(afterSettled(mark, print, 4, Date.parse(mark.at) + AFTER_SETTLED_MS)).toBe(false);
    expect(afterSettled(null, print, 4, now)).toBe(false);
    expect(afterMarkOf({ after: mark })).toEqual(mark);
  });
  it("unsettled: every part runs on the same conditions as before", () => {
    const p = afterPlan({ settled: false, inserted: 0, laterLines: 1, reversed: 2, folds: 1, checksRecorded: 0, wireDrops: "x", lastWireDrops: "x" });
    expect(AFTER_PARTS.every(k => p[k])).toBe(true);
  });
  it("a build that stored a story runs each part as before, even when settled", () => {
    const p = afterPlan({ settled: true, inserted: 1, laterLines: 1, reversed: 1, folds: 1, checksRecorded: 0, wireDrops: "x", lastWireDrops: "x" });
    expect(AFTER_PARTS.every(k => p[k])).toBe(true);
  });
  it("settled with nothing stored skips each part", () => {
    const p = afterPlan({ settled: true, inserted: 0, laterLines: 0, reversed: 3, folds: 0, checksRecorded: 0, wireDrops: "x", lastWireDrops: "x" });
    expect(AFTER_PARTS.filter(k => p[k])).toEqual([]);
  });
  it("settled: new verdicts re-run re-reads and retirements; changed news refusals re-run pitches", () => {
    expect(afterPlan({ settled: true, inserted: 0, laterLines: 0, reversed: 1, folds: 0, checksRecorded: 2, wireDrops: "x", lastWireDrops: "x" })).toMatchObject({ reread: true, retire: true, numbers: false, pitches: false });
    expect(afterPlan({ settled: true, inserted: 0, laterLines: 0, reversed: 0, folds: 0, checksRecorded: 0, wireDrops: "y", lastWireDrops: "x" }).pitches).toBe(true);
  });
});

describe("runBuild after-store parts", () => {
  const counted = () => {
    const calls: string[] = [];
    const deps = { load: async () => goldenInput(), existing: async () => [], insert: async (r: unknown[]) => r.length,
      assignNumbers: async () => (calls.push("numbers"), 0), keepCrops: async () => (calls.push("kept_crops"), 0),
      retireRereads: async () => (calls.push("reread"), 0), pitches: async () => (calls.push("pitches"), 0) };
    return { calls, deps };
  };
  it("a build with work (unsettled) calls each part, as before", async () => {
    const { runBuild } = await import("./build.server");
    const { calls, deps } = counted();
    const r = await runBuild(deps as never, { now: () => Date.parse(goldenInput().now) });
    expect(calls).toEqual(["numbers", "kept_crops", "reread", "pitches"]);
    expect(r.after_ok).toBe(true);
  });
  it("a timed build puts the numbering's reads on its counts (numbers_*_ms), and an untimed one still numbers", async () => {
    const { runBuild } = await import("./build.server"), { newTiming } = await import("./build-timing");
    const { deps } = counted(), timing = newTiming(), seen: string[] = [];
    const marked = { ...deps, unnumbered: async () => true, assignNumbers: async (mark?: (k: string, ms: number) => void) => { mark?.("stories", 12); mark?.("edits", 3); seen.push(mark ? "marked" : "plain"); return 0; } };
    await runBuild(marked as never, { now: () => Date.parse(goldenInput().now), timing });
    expect(timing.counts).toMatchObject({ numbers_stories_ms: 12, numbers_edits_ms: 3 });
    expect(typeof timing.counts?.["numbers_unnumbered_ms"]).toBe("number");
    await runBuild(marked as never, { now: () => Date.parse(goldenInput().now) });
    expect(seen).toEqual(["marked", "plain"]);
  });
  it("tick: a timed build waits one zero timer after a computing step (the host's clock catches up); an untimed one does not wait", async () => {
    const { tick, newTiming } = await import("./build-timing");
    let fired = false; setTimeout(() => { fired = true; }, 0);
    await tick(undefined); expect(fired).toBe(false);
    await tick(newTiming()); expect(fired).toBe(true);
  });
  it("a settled build that stores nothing calls none of them, and the plan is the same", async () => {
    const { runBuild } = await import("./build.server");
    const a = counted(), b = counted(), t = () => Date.parse(goldenInput().now);
    const first = await runBuild(a.deps as never, { now: t });
    const noStore = { ...b.deps, insert: async () => 0 };
    const second = await runBuild(noStore as never, { now: t, after: { settled: true, lastWireDrops: first.wire_drops ?? null } });
    expect(b.calls).toEqual([]);
    expect(second.after_ran).toEqual([]);
    expect(JSON.stringify(second.plan)).toBe(JSON.stringify(first.plan));
  });
});

describe("history in slices", () => {
  it("slices cover every domain once, in order", () => {
    expect(sliceBounds(["g", "p"])).toEqual([{ below: "g" }, { from: "g", below: "p" }, { from: "p" }]);
  });
  it("joined slices are the one walk's rows in its order", async () => {
    const rows = ["a.com", "b.io", "g.com", "h.co", "p.app", "z.dev"].flatMap(d => [{ domain: d, quarter: "2026-Q3" }, { domain: d, quarter: "2026-Q4" }]);
    const db = { from: () => { let lo = "", hi = "\uffff"; const q = { select: () => q, eq: () => q, or: () => q, gte: (_: string, v: string) => (lo = v, q), lt: (_: string, v: string) => (hi = v, q), order: () => q,
      limit: async () => ({ data: rows.filter(r => r.domain >= lo && r.domain < hi), error: null }) }; return q; } };
    expect(await historyRowsSliced(db as never, "domain,quarter", {}, ["g", "p"])).toEqual(rows);
  });
});

describe("1 Dec · cheaper after-store", () => {
  const base = { settled: false, inserted: 0, laterLines: 0, reversed: 0, folds: 0, checksRecorded: 0, wireDrops: "a", lastWireDrops: "a" };
  it("no stored pitch → pitches do no work, even when refusals changed or the build is unsettled", () => {
    expect(afterPlan({ ...base, wireDrops: "b", pitch: 0 }).pitches).toBe(false);
    expect(afterPlan({ ...base, pitch: 0 }).pitches).toBe(false);
  });
  it("a new or changed refusal with pitches stored → pitches answered as today; none → no work when settled", () => {
    expect(afterPlan({ ...base, settled: true, wireDrops: "b", pitch: 7 }).pitches).toBe(true);
    expect(afterPlan({ ...base, settled: true, pitch: 7 }).pitches).toBe(false);
    expect(afterPlan({ ...base, wireDrops: "b" }).pitches).toBe(true);
  });
  it("numbering runs only when a story may lack a number", () => {
    expect(numbersDue({ unnumbered: false, inserted: 0, editsMoved: false })).toBe(false);
    expect(numbersDue({ unnumbered: true, inserted: 0, editsMoved: false })).toBe(true);
    expect(numbersDue({ unnumbered: false, inserted: 1, editsMoved: false })).toBe(true);
    expect(numbersDue({ unnumbered: false, inserted: 0, editsMoved: true })).toBe(true);
  });
  it("the build's writer step needs the writer's minimum room", () => {
    expect(writerRoom(20_000, 6_000, 15_000)).toBe(false);
    expect(writerRoom(21_000, 6_000, 15_000)).toBe(true);
  });
});
