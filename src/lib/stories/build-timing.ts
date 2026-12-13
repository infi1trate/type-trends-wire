// Story build room · where a full build's time goes. Pure: a clock in, milliseconds per phase out, plus the phases still open (a build
// cut off by its deadline says where it was). Stored in the story-build finish row's detail as `ms`, on success and on a time-out.
export const LOAD_PHASES = ["runs", "events", "checks", "wire", "sites_history", "texts", "census", "quiet", "steady", "rebrands"] as const;
// record_checks, existing, plan, why, census_record, after_store (lines, numbers, kept crops, retirements, folds, re-reads, pitches) and desks
// are the steps between load and sheets that the finish row did not name before (30 Nov: 11.7 s total, about 6 s named).
// texts_snap / texts_calls / texts_carousel are the three reads inside "texts" (10 Dec: texts stayed at 3–4 s after the pooling that
// fixed "steady"; which of the three is slow was not known).
export const BUILD_PHASES = ["load", ...LOAD_PHASES, "texts_snap", "texts_calls", "texts_carousel", "record_checks", "calls", "existing", "candidates", "plan", "why", "census_record", "store", "after_store", "after_lines", "after_numbers", "after_kept_crops", "after_retire", "after_folds", "after_reread", "after_pitches", "desks", "sheets", "writer"] as const;
export type BuildPhase = (typeof BUILD_PHASES)[number];
export type BuildTiming = { ms: Partial<Record<BuildPhase, number>>; open: BuildPhase[]; first: Partial<Record<BuildPhase, number>>; clock: () => number;
  /** 1 Dec · checks_judged / checks_reused / rebrands_judged / rebrands_reused, and the ids judged this build (to stamp). */ counts?: Record<string, number>; judged?: number[]; judgedAt?: string; /** Roadmap 3 · the stored verdicts and marks the load read, handed to record_checks. */ checksKnown?: unknown };

export const newTiming = (clock: () => number = Date.now): BuildTiming => ({ ms: {}, open: [], first: {}, clock });

/** Times one phase: wall time from its first start to its last end (parts of one phase run side by side count once); without a timing object it only runs the work. */
export async function timed<T>(t: BuildTiming | undefined, phase: BuildPhase, work: () => PromiseLike<T> | T): Promise<T> {
  if (!t) return await work();
  const s = (t.first[phase] ??= t.clock());
  t.open.push(phase);
  try { return await work(); } finally {
    t.ms[phase] = Math.max(t.ms[phase] ?? 0, t.clock() - s);
    const i = t.open.indexOf(phase); if (i >= 0) t.open.splice(i, 1);
  }
}

/** The finish row's `ms`: every finished phase in milliseconds, `total`, and `in` (the phases open when it was written: a time-out's place). */
export function timingDetail(t: BuildTiming | undefined, startedAt: number, now: number): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const p of BUILD_PHASES) { const v = t?.ms[p]; if (v != null) out[p] = Math.round(v); }
  out["total"] = Math.round(now - startedAt);
  if (t?.open.length) out["in"] = [...new Set(t.open)].join(", ");
  return out;
}

/** Story build room · how much room a full build needs before it is started: the slowest core (all but the writer and the desks' sheets,
 *  which stop at their own deadlines) of the last BUILD_NEED_RUNS full builds plus BUILD_NEED_MARGIN_MS, never under BUILD_NEED_FLOOR_MS. */
export const BUILD_NEED_FLOOR_MS = 8_000, BUILD_NEED_MARGIN_MS = 2_000, BUILD_NEED_RUNS = 5;
export const buildCoreMs = (ms: Record<string, unknown> | null | undefined): number | null => {
  const n = (k: string) => (typeof ms?.[k] === "number" ? (ms[k] as number) : 0);
  return typeof ms?.["total"] === "number" && !ms["in"] ? Math.max(0, n("total") - n("writer") - n("sheets")) : null;
};
/** `recent`: the `ms` of finished full builds, newest first (a cut-off build's `ms` carries `in` and does not count). */
export function buildNeedMs(recent: readonly (Record<string, unknown> | null | undefined)[]): number {
  const cores = recent.map(buildCoreMs).filter((x): x is number => x != null).slice(0, BUILD_NEED_RUNS);
  return Math.max(BUILD_NEED_FLOOR_MS, cores.length ? Math.max(...cores) + BUILD_NEED_MARGIN_MS : 0);
}
/** The most room a build is ever given: going first in a job of `limitMs`, less the 10 s the job keeps for what follows the build and
 *  FIRST_TURN_SLACK_MS for the marked work and the quick check before it. A need above that can never be met, and waiting cannot make
 *  it so, so the need is capped there (the build's own deadline still stops a build that runs long). 30 Nov, 5:31 pm ET: one 15.7 s
 *  build set the need to 15.9 s against 15.6 s of first-turn room; no build started for sixteen hours, each slot recording an ok
 *  "not run", and with no new build the need never came down. */
export const JOB_KEEPS_MS = 10_000, FIRST_TURN_SLACK_MS = 2_500;
export const bestRoomMs = (limitMs: number) => Math.max(0, limitMs - JOB_KEEPS_MS - FIRST_TURN_SLACK_MS);
export const cappedNeedMs = (needMs: number, limitMs: number) => Math.min(needMs, bestRoomMs(limitMs));
/** A full build is started only when the room left covers what it needs. */
export const roomFor = (leftMs: number, needMs: number) => leftMs >= needMs;

/** 1 Dec · the host's clock stands still while code runs and catches up at the next read or timer. A step that only computes therefore
 *  read 0 ms and its time landed on whichever read came next (the "3 to 7 s" numbering and sheets reads that took under 0.1 s in the
 *  database). A zero timer at the end of such a step lets the clock catch up so the step shows its own time. Timed builds only. */
export const tick = (t: BuildTiming | undefined): Promise<void> => t ? new Promise<void>(r => setTimeout(r, 0)) : Promise.resolve();
