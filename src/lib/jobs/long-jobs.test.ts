// Homes with honest timing · one long job per quiet pass: the chooser, the minimums, the Digest's one call per pass, the hold, readable
// errors and the run rows.
import { describe, expect, it } from "vitest";
import * as lj from "./long-jobs";
import { runLongJob, type LongDeps, type LongFacts } from "./long-jobs.server";
import { afterAnswer, type ReviewOut } from "./review-passes.server";
import { HOST_AFTER_ANSWER_MS } from "./wire-followups";
import { DIGEST_CALL_MIN_MS, writeDigests, type DigestIO } from "../digest/writer.server";
import { DRAFTS_ROOM_MS } from "../newsroom/publisher.server";
import { HOLD_JOBS } from "../newsroom/passes";
import { weekRange } from "../digest/week";
import { advanceFollowUps, forecastRunners, type StepStore } from "./steps.server";
import { queueRows, type StepRow } from "./steps";
import { jobLines, RUN_JOBS } from "./runs";

const C = { digestCallMinMs: DIGEST_CALL_MIN_MS, draftsRoomMs: DRAFTS_ROOM_MS };
describe("the chooser", () => {
  it("takes the first owed job in order: writer, digest, drafts, taste", () => {
    expect(lj.LONG_JOBS).toEqual(["writer", "digest", "drafts", "taste"]);
    expect(lj.chooseLongJob({ writer: true, digest: true, taste: true }, null)).toBe("writer");
    expect(lj.chooseLongJob({ drafts: true, taste: true }, null)).toBe("drafts");
    expect(lj.chooseLongJob({}, null)).toBeNull();
  });
  it("nothing starves: the job after the last one goes, round the circle", () => {
    const owed = { writer: true, digest: true, taste: true };
    expect(lj.chooseLongJob(owed, "writer")).toBe("digest");
    expect(lj.chooseLongJob(owed, "digest")).toBe("taste");
    expect(lj.chooseLongJob(owed, "taste")).toBe("writer");
    let last: lj.LongJob | null = "writer"; const seen = new Set<string>();
    for (let i = 0; i < 4; i++) { last = lj.chooseLongJob(owed, last); seen.add(last!); }
    expect(seen).toEqual(new Set(["writer", "digest", "taste"]));
    expect(lj.chooseLongJob({ writer: true }, "writer")).toBe("writer");   // alone, it goes again
  });
  it("the last job is the newest long-job start row, a not-run included (it had its turn)", () => {
    const rows: lj.LongRunRow[] = [{ id: 5, at: "", job: "taste-refresh", phase: "start", start_id: null, ok: null, note: "run 17" }, { id: 6, at: "", job: "taste-refresh", phase: "finish", start_id: 5, ok: true, note: lj.notRunNote("taste", 9000, 21000) }, { id: 3, at: "", job: "digest-writer", phase: "start", start_id: null, ok: null, note: "digest" }];
    expect(lj.lastLongJob(rows)).toBe("taste");
    expect(lj.lastLongJob([])).toBeNull();
  });
  it("a story waiting for review comes first: no long job then; a quiet quick pass runs the long job, not the writer directly", async () => {
    let t = 0; const ran: string[] = [];
    const deps = (r: ReviewOut) => ({ review: async () => { t += 300; return r; }, writer: async () => { ran.push("writer"); }, long: async () => { ran.push("long"); return ""; }, now: () => t });
    expect(await afterAnswer(deps({ ran: true, why: "1 checked", items: ["s1"], ms: 300 }))).toBe("reviewed");
    expect(ran).toEqual([]);
    expect(await afterAnswer(deps({ ran: false, why: "nothing waiting", items: [], ms: 80 }))).toBe("reviewed, then a long job");
    expect(ran).toEqual(["long"]);
  });
});

describe("honest minimums", () => {
  it("the Digest call's room: the longest call measured (11.2 s) plus a margin; the drafts room: the publisher's longest (4.3 s) and its sheet", () => {
    expect(DIGEST_CALL_MIN_MS).toBe(16_000); expect(DIGEST_CALL_MIN_MS).toBeGreaterThan(11_200 * 1.3);
    expect(DRAFTS_ROOM_MS).toBe(12_000); expect(DRAFTS_ROOM_MS).toBeGreaterThan(4_300 * 2);
  });
  it("every job fits the window left after a quiet review pass at its slowest (2 s)", () => {
    const left = lj.roomLeft(0, 2_000);
    expect(left).toBe(HOST_AFTER_ANSWER_MS - lj.LONG_STORE_MS - 2_000);
    for (const j of lj.LONG_JOBS) expect(lj.needsMs(j, C)).toBeLessThanOrEqual(left);
    expect(lj.needsMs("digest", C)).toBe(22_000); expect(lj.needsMs("taste", C)).toBe(21_000); expect(lj.needsMs("writer", C)).toBe(0);
  });
});

const fakeDeps = (f: LongFacts, now: () => number) => {
  const seen = { notRun: [] as string[], ran: [] as { job: string; deadline: number }[] };
  const run = Object.fromEntries(lj.LONG_JOBS.map(j => [j, async (_t0: number, deadline: number) => { seen.ran.push({ job: j, deadline }); return j; }])) as unknown as LongDeps["run"];
  const deps: LongDeps = { facts: async () => f, needs: j => lj.needsMs(j, C), run, notRun: async (_j, note) => { seen.notRun.push(note); }, now };
  return { deps, seen };
};
describe("the long-job pass (fake I/O)", () => {
  it("runs the chosen job once with the window's end as its deadline", async () => {
    const { deps, seen } = fakeDeps({ owed: { taste: true }, last: null, tasteRun: 17 }, () => 1_000);
    expect(await runLongJob(deps, 0)).toBe("taste");
    expect(seen.ran).toEqual([{ job: "taste", deadline: HOST_AFTER_ANSWER_MS - lj.LONG_STORE_MS }]);
  });
  it("a job that does not fit writes an ok not-run row instead of starting", async () => {
    const { deps, seen } = fakeDeps({ owed: { digest: true }, last: null, tasteRun: null }, () => 10_000);
    const note = await runLongJob(deps, 0);
    expect(note).toBe("digest-writer · not run: 17.0 s left, needs 22.0 s"); expect(seen.notRun).toEqual([note]); expect(seen.ran).toEqual([]);
    expect(lj.isNotRun(note)).toBe(true);
  });
  it("an idle writer pass (nothing it could do, no row) hands its turn to the next owed job in the same pass", async () => {
    // 30 Nov: allowance spent, rewrites queued, the taste refresh cut off once. The writer was owed and idle on every pass and stayed first.
    const { deps, seen } = fakeDeps({ owed: { writer: true, taste: true }, last: "taste", tasteRun: 17 }, () => 1_500);
    deps.run = { ...deps.run, writer: async () => { seen.ran.push({ job: "writer", deadline: 0 }); return `${lj.WRITER_IDLE}no call made`; } };
    expect(await runLongJob(deps, 0)).toBe("taste");
    expect(seen.ran.map(r => r.job)).toEqual(["writer", "taste"]);
  });
  it("an idle writer with nothing else owed ends the pass; a writer that wrote keeps the pass to itself", async () => {
    const idle = fakeDeps({ owed: { writer: true }, last: null, tasteRun: null }, () => 1_000);
    idle.deps.run = { ...idle.deps.run, writer: async () => `${lj.WRITER_IDLE}queue empty` };
    expect(await runLongJob(idle.deps, 0)).toBe(`${lj.WRITER_IDLE}queue empty`);
    const wrote = fakeDeps({ owed: { writer: true, drafts: true }, last: null, tasteRun: null }, () => 1_000);
    expect(await runLongJob(wrote.deps, 0)).toBe("writer"); expect(wrote.seen.ran.map(r => r.job)).toEqual(["writer"]);
  });
  it("after an idle writer the next job still needs its room: too late in the window it is recorded as not run", async () => {
    let t = 1_000;
    const { deps, seen } = fakeDeps({ owed: { writer: true, taste: true }, last: "taste", tasteRun: 17 }, () => t);
    deps.run = { ...deps.run, writer: async () => { t = 9_000; return `${lj.WRITER_IDLE}no call made`; } };
    const note = await runLongJob(deps, 0);
    expect(note).toBe("taste-refresh · not run: 18.0 s left, needs 21.0 s"); expect(seen.notRun).toEqual([note]);
  });
  it("nothing owed: no run, no row", async () => {
    const { deps, seen } = fakeDeps({ owed: {}, last: "writer", tasteRun: null }, () => 0);
    expect(await runLongJob(deps, 0)).toBe("nothing owed"); expect(seen.ran).toEqual([]); expect(seen.notRun).toEqual([]);
  });
  it("facts that throw end quietly with a readable note", async () => {
    const { deps } = fakeDeps({ owed: {}, last: null, tasteRun: null }, () => 0);
    deps.facts = async () => { throw { code: "57014", message: "canceling statement due to statement timeout" }; };
    expect(await runLongJob(deps, 0)).toBe("long job · failed: 57014: canceling statement due to statement timeout");
  });
  it("the three new jobs are registered for run rows, and a not-run (ok) row is not a failure on /desk", () => {
    for (const j of Object.values(lj.LONG_RUN_JOB)) expect(RUN_JOBS).toHaveProperty(j);
    const now = Date.parse("2026-11-30T12:00:00Z");
    const line = jobLines([{ job: "taste-refresh", started_at: "2026-11-30T11:00:00Z", finished_at: "2026-11-30T11:00:01Z", ok: true, ms: 50, note: lj.notRunNote("taste", 9000, 21000), unfinished: false } as never], now).find(l => l.job === "taste-refresh");
    expect(line?.failed).toBe(0);
  });
});

describe("the Digest writer's home", () => {
  it("respects a job hold named digest, and the door accepts that hold", () => {
    expect(HOLD_JOBS).toContain("digest");
    const f = { held: false, callsToday: 0, unpassedWeeks: 1, ranToday: false, lastRunAgoMs: null };
    expect(lj.digestOwed(f)).toBe(true);
    expect(lj.digestOwed({ ...f, held: true })).toBe(false);
  });
  it("owed only under the daily allowance, spaced 30 minutes, for an unpassed week or the day's first look", () => {
    const f = { held: false, callsToday: 0, unpassedWeeks: 0, ranToday: true, lastRunAgoMs: 3 * 3600_000 };
    expect(lj.digestOwed(f)).toBe(false);
    expect(lj.digestOwed({ ...f, ranToday: false })).toBe(true);
    expect(lj.digestOwed({ ...f, unpassedWeeks: 1, callsToday: 2 })).toBe(false);
    expect(lj.digestOwed({ ...f, unpassedWeeks: 1, lastRunAgoMs: 10 * 60_000 })).toBe(false);
  });
  it("the open weeks on Mon 30 Nov are the closed weeks still inside the rewrite window", () => {
    const w = lj.openDigestWeeks(Date.parse("2026-11-30T16:00:00Z"));
    expect(w[0]).toBe("2026-W48"); expect(w).toContain("2026-W47"); expect(w).not.toContain("2026-W49");
  });
  it("split: one model call per pass; the next call of the plan is left for a later pass", async () => {
    const end = Date.parse(weekRange("2026-W47")!.endIso), now = end + 864e5; let calls = 0; const inserted: unknown[] = [];
    const io: DigestIO = { metas: async () => [], runs: () => true, call: async () => { calls++; return { raw: { nope: 1 }, cost: 0.01 }; }, insert: async r => { inserted.push(r); return true; } };
    const job = { week: "2026-W47", sheet: {} as never, hash: "h1", subject: [], fallback: { headline: "h", deck: "d", argument: [], changes: [], chart_caption: "", use: "" } };
    const r = await writeDigests([job], io, { names: [] }, { deadline: now + 60_000, now: () => now, perPass: 1 });
    expect(calls).toBe(1); expect(r.calls).toBe(1); expect(inserted).toHaveLength(1);   // the attempt is stored, so the next pass carries on
  });
});

describe("the taste refresh's home", () => {
  const row = (id: number, phase: string, note: string, o: Partial<lj.LongRunRow> = {}): lj.LongRunRow => ({ id, at: "2026-11-30T10:00:00Z", job: "taste-refresh", phase, start_id: null, ok: null, note, ...o });
  const now = Date.parse("2026-11-30T12:00:00Z");
  it("owed until the newest ok run has a finished refresh; a cut-off or failed try is retried, at most three tries per run", () => {
    expect(lj.tasteOwed(lj.tasteFacts([], 17, now))).toBe(true);
    const done = [row(1, "start", "run 17"), row(2, "finish", "taste-refresh · run 17 done", { start_id: 1, ok: true })];
    expect(lj.tasteOwed(lj.tasteFacts(done, 17, now))).toBe(false);
    const cut = [row(1, "start", "run 17"), row(3, "start", "run 17"), row(4, "finish", "taste-refresh · run 17 failed: x", { start_id: 3, ok: false })];
    expect(lj.tasteFacts(cut, 17, now).failedTries).toBe(2); expect(lj.tasteOwed(lj.tasteFacts(cut, 17, now))).toBe(true);
    expect(lj.tasteOwed(lj.tasteFacts([...cut, row(5, "start", "run 17")], 17, now))).toBe(false);
    const notRun = [row(1, "start", "run 17"), row(2, "finish", lj.notRunNote("taste", 1, 2), { start_id: 1, ok: true })];
    expect(lj.tasteOwed(lj.tasteFacts(notRun, 17, now))).toBe(true);   // a not-run is neither done nor a failed try
    expect(lj.tasteFacts(notRun, 17, now).failedTries).toBe(0);
  });
  it("a failed or cut-off try counts for half a day, then the refresh is tried again (6 Dec: three early failures ended it for a week)", () => {
    const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const early = [row(1, "start", "run 18", { at: at(7.5) }), row(2, "start", "run 18", { at: at(6.6) }), row(3, "start", "run 18", { at: at(5.2) })];
    expect(lj.tasteFacts(early, 18, now).failedTries).toBe(3); expect(lj.tasteOwed(lj.tasteFacts(early, 18, now))).toBe(false);
    const later = now + 5 * 3_600_000;   // the first try is now 12.5 h old
    expect(lj.tasteFacts(early, 18, later).failedTries).toBe(2); expect(lj.tasteOwed(lj.tasteFacts(early, 18, later))).toBe(true);
    const failed = [row(1, "start", "run 18", { at: at(13) }), row(2, "finish", "taste-refresh · run 18 failed: x", { start_id: 1, ok: false, at: at(13) })];
    expect(lj.tasteFacts(failed, 18, now).failedTries).toBe(0);
    expect(lj.TASTE_TRY_COUNTS_MS).toBe(12 * 3_600_000);
  });
  it("a try still running is not started again", () => {
    expect(lj.tasteOwed(lj.tasteFacts([row(1, "start", "run 17", { at: new Date(now - 10_000).toISOString() })], 17, now))).toBe(false);
  });
  it("the forecast follow-up step hands over without running the refresh", async () => {
    expect(await forecastRunners["taste"]!("17")).toEqual({ ok: true, handed: "review-passes" });
  });
});

describe("readable errors", () => {
  it("never [object Object]", () => {
    expect(lj.errorText(new TypeError("boom"))).toBe("TypeError: boom");
    expect(lj.errorText({ code: "57014", message: "statement timeout" })).toBe("57014: statement timeout");
    expect(lj.errorText({ foo: 1 })).toBe('{"foo":1}');
    expect(lj.errorText({})).not.toBe("[object Object]");
  });
  it("a follow-up step that throws a database error object stores its code and message", async () => {
    let rows: StepRow[] = queueRows("forecast", "16", ["x"], new Date(0).toISOString()); const details: (string | null)[] = [];
    const store: StepStore = { open: async () => rows, insert: async () => {}, claim: async () => true, finish: async (_r, status, _n, detail) => { details.push(detail); rows = rows.map(r => ({ ...r, status })); } };
    await advanceFollowUps(Date.now(), { forecast: { x: async () => { throw { code: "PGRST", message: "bad" }; } } }, store);
    expect(details).toEqual(["PGRST: bad"]);
  });
});
