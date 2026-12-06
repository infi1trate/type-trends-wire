// Homes with honest timing · ONE LONG JOB PER QUIET PASS (pure). The review-passes route answers at once and works after the answer,
// inside the HOST_AFTER_ANSWER_MS the host keeps such work alive. When its story review pass is quiet and quick, a cheap chooser picks at
// most one long job and gives it the whole window that is left, deadline passed in: the story writer pass, the Digest writer, the
// publisher's drafts call or the taste refresh. A story waiting for review always comes first (the chooser never runs then). Nothing
// starves: the choice rotates from the job that ran last. A job that does not fit what is left writes an ok "not run" row.
import { HOST_AFTER_ANSWER_MS } from "./wire-followups";
import { DIGEST_PER_DAY } from "../digest/writer";
import { REWRITE_DAYS } from "../digest/writer";
import { weekRange } from "../digest/week";

export const LONG_JOBS = ["writer", "digest", "drafts", "taste"] as const;
export type LongJob = (typeof LONG_JOBS)[number];
/** The job_runs name each long job writes. */
export const LONG_RUN_JOB = { writer: "writer-pass", digest: "digest-writer", drafts: "drafts-pass", taste: "taste-refresh" } as const satisfies Record<LongJob, string>;
export const jobOfRun = (run: string): LongJob | null => (Object.keys(LONG_RUN_JOB) as LongJob[]).find(j => LONG_RUN_JOB[j] === run) ?? null;
/** Kept at the end of the window for the job's finish row. */
export const LONG_STORE_MS = 3_000;
/** Time left for a long job in a window handed over at `t0`. */
export const roomLeft = (t0: number, now: number) => t0 + HOST_AFTER_ANSWER_MS - LONG_STORE_MS - now;

/** Digest: digestJobs took 3.5 and 3.8 s for one open week (30 Nov); two weeks can be open, so 6 s. */
export const DIGEST_LOAD_MS = 6_000;
/** Taste refresh: 14.8–16.1 s at 566 brands in five timed runs after this change (reads and counting); the write is one RPC. */
export const TASTE_NEEDS_MS = 21_000;
/** The room each job needs to start. The writer pass judges its own room (its load, then calls of CALL_MS each), so it needs none here.
 *  Digest = its load + DIGEST_CALL_MIN_MS; drafts = DRAFTS_ROOM_MS (constants passed in by the server side so they stay in one place). */
export const needsMs = (job: LongJob, c: { digestCallMinMs: number; draftsRoomMs: number }): number =>
  job === "writer" ? 0 : job === "digest" ? DIGEST_LOAD_MS + c.digestCallMinMs : job === "drafts" ? c.draftsRoomMs : TASTE_NEEDS_MS;

/** The job for this pass: the first owed job after the one that ran last, in LONG_JOBS order, round the circle (so with several owed,
 *  each gets its turn and none waits more than LONG_JOBS.length passes); with none owed, null. */
export function chooseLongJob(owed: Partial<Record<LongJob, boolean>>, last: LongJob | null): LongJob | null {
  const from = last ? LONG_JOBS.indexOf(last) + 1 : 0;
  for (let i = 0; i < LONG_JOBS.length; i++) { const j = LONG_JOBS[(from + i) % LONG_JOBS.length]!; if (owed[j]) return j; }
  return null;
}
/** The writer pass had nothing it could do (queue empty, allowance spent, backing off) and wrote no run row. Its turn is then not used
 *  up: the pass goes on to the next owed job. 30 Nov: with the day's allowance spent and rewrites still queued, the writer was "owed"
 *  on every pass, did nothing, left no row, and so stayed first in the rotation; the taste refresh's retry and the drafts call waited
 *  behind it for the rest of the day. */
export const WRITER_IDLE = "writer pass · idle: ";
export const writerIdle = (note: string) => note.startsWith(WRITER_IDLE);
const secs = (ms: number) => (Math.max(0, ms) / 1000).toFixed(1);
/** The note of a job not started for want of room (an ok row; health does not count it). */
export const notRunNote = (job: LongJob, leftMs: number, needMs: number) => `${LONG_RUN_JOB[job]} · not run: ${secs(leftMs)} s left, needs ${secs(needMs)} s`;
export const isNotRun = (note: string | null | undefined) => / · not run: /.test(note ?? "");

/** Readable error text: name and message for errors, code and message for database error objects, never "[object Object]". */
export function errorText(e: unknown, max = 200): string {
  let s: string;
  if (e instanceof Error) s = `${e.name}: ${e.message}`;
  else if (e && typeof e === "object") { const o = e as Record<string, unknown>, head = [o["name"], o["code"]].filter(x => typeof x === "string" && x).join(" "), msg = typeof o["message"] === "string" ? o["message"] : typeof o["details"] === "string" ? o["details"] : ""; s = head || msg ? `${head || "Error"}: ${msg || "no message"}` : (() => { try { return JSON.stringify(e); } catch { return "Error: unreadable"; } })(); }
  else s = String(e);
  return s.replace(/\s+/g, " ").slice(0, max);
}

/** Digest: a Digest run is spaced at least this far from the last (each pass makes one call; the next call of the plan follows a pass later). */
export const DIGEST_GAP_MS = 30 * 60_000;
/** The closed ISO weeks still inside REWRITE_DAYS at `now` (newest first): the weeks the Digest writer may owe. */
export function openDigestWeeks(now: number): string[] {
  const out: string[] = [];
  for (let d = 0; d <= REWRITE_DAYS + 7; d++) {
    const t = new Date(now - d * 864e5), w = isoWeek(t), r = weekRange(w);
    if (r && Date.parse(r.endIso) <= now && now <= Date.parse(r.endIso) + REWRITE_DAYS * 864e5 && !out.includes(w)) out.push(w);
  }
  return out;
}
function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())), day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear(), w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
}
/** Owed a Digest run: not held, today's Digest calls under DIGEST_PER_DAY, no Digest run in the last DIGEST_GAP_MS, and either an open
 *  week with no passed text or no Digest run yet today (the daily look that notices a changed sheet). */
export function digestOwed(f: { held: boolean; callsToday: number; unpassedWeeks: number; ranToday: boolean; lastRunAgoMs: number | null }): boolean {
  if (f.held || f.callsToday >= DIGEST_PER_DAY) return false;
  if (f.lastRunAgoMs != null && f.lastRunAgoMs < DIGEST_GAP_MS) return false;
  return f.unpassedWeeks > 0 || !f.ranToday;
}
/** Taste: tries for one forecast run before it waits for the next run (a cut-off try counts). */
export const TASTE_TRIES = 3;
/** A taste-refresh start this recent with no finish is still running. */
export const TASTE_RUNNING_MS = 60_000;
/** A failed or cut-off try stops counting after this long, so the refresh is tried again later the same day (at most TASTE_TRIES per
 *  half day). Before, three early failures ended it until the next forecast run a week on: run 18 was started at 4:33, 5:23 and
 *  6:48 am on Sun 6 Dec, never finished, and nothing tried again. */
export const TASTE_TRY_COUNTS_MS = 12 * 3_600_000;
/** Owed a taste refresh: the newest ok forecast run has no finished refresh, fewer than TASTE_TRIES tries failed for it, none running. */
export function tasteOwed(f: { latestRun: number | null; doneRun: number | null; failedTries: number; runningAgoMs: number | null }): boolean {
  if (f.latestRun == null || (f.doneRun != null && f.doneRun >= f.latestRun)) return false;
  if (f.runningAgoMs != null && f.runningAgoMs < TASTE_RUNNING_MS) return false;
  return f.failedTries < TASTE_TRIES;
}
export type LongRunRow = { id: number; at: string; job: string; phase: string; start_id: number | null; ok: boolean | null; note: string | null };
/** The taste facts from job_runs rows of `taste-refresh` (start notes "run N"; finish notes "taste · run N done"). */
export function tasteFacts(rows: readonly LongRunRow[], latestRun: number | null, now: number) {
  const mine = rows.filter(r => r.job === LONG_RUN_JOB.taste), runOf = (note: string | null) => Number(/run (\d+)/.exec(note ?? "")?.[1] ?? NaN);
  const finishes = new Map(mine.filter(r => r.phase === "finish").map(r => [r.start_id, r]));
  let doneRun: number | null = null, failedTries = 0, runningAgoMs: number | null = null;
  for (const s of mine.filter(r => r.phase === "start")) {
    const f = finishes.get(s.id), run = runOf(s.note), ago = now - Date.parse(s.at);
    if (f?.ok && !isNotRun(f.note) && Number.isFinite(run)) doneRun = Math.max(doneRun ?? run, run);
    else if (run === latestRun && f && !f.ok) { if (ago < TASTE_TRY_COUNTS_MS) failedTries++; }
    else if (run === latestRun && !f) { if (ago < TASTE_RUNNING_MS) runningAgoMs = runningAgoMs == null ? ago : Math.min(runningAgoMs, ago); else if (ago < TASTE_TRY_COUNTS_MS) failedTries++; }
  }
  return { latestRun, doneRun, failedTries, runningAgoMs };
}
/** The long job that ran last: the newest start row of a long job, a "not run" included (it had its turn; otherwise a job that never fits
 *  would be chosen every pass and starve the rest). A writer pass with an empty queue writes no row. */
export function lastLongJob(rows: readonly LongRunRow[]): LongJob | null {
  const s = [...rows].filter(r => r.phase === "start" && jobOfRun(r.job)).sort((a, b) => b.id - a.id)[0];
  return s ? jobOfRun(s.job) : null;
}
