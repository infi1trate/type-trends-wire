// Homes with honest timing · the long-job chooser's I/O (rules in long-jobs.ts). Runs after a quiet, quick story review pass inside the
// review-passes route's after-answer window: cheap indexed reads decide which long jobs are owed, at most one runs with the whole window
// that is left, and every job started writes a start and a finish row in job_runs with `ms` per phase (an ok "not run" row when the
// window is too short). Service role only. Never throws.
import * as lj from "./long-jobs";
import type { LongJob, LongRunRow } from "./long-jobs";

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];
export type LongFacts = { owed: Partial<Record<LongJob, boolean>>; last: LongJob | null; tasteRun: number | null };
export type LongDeps = {
  facts: () => Promise<LongFacts>;
  needs: (job: LongJob) => number;
  /** Each job's run; `t0` is the hand-over, `deadline` the end of its room. Writes its own run rows; never throws. */
  run: Record<LongJob, (t0: number, deadline: number, f: LongFacts) => Promise<string>>;
  /** The ok "not run" row (a start and a finish). */
  notRun: (job: LongJob, note: string, f: LongFacts) => Promise<void>;
  now: () => number;
};

/** One long job for a window handed over at `t0`, or none. Never throws. */
export async function runLongJob(deps: LongDeps, t0: number): Promise<string> {
  try {
    const f = await deps.facts(), job = lj.chooseLongJob(f.owed, f.last);
    if (!job) return "nothing owed";
    const go = async (j: LongJob) => {
      const left = lj.roomLeft(t0, deps.now()), need = deps.needs(j);
      if (left < need) { const note = lj.notRunNote(j, left, need); await deps.notRun(j, note, f); return note; }
      return deps.run[j](t0, t0 + lj.roomLeft(t0, t0), f);
    };
    const note = await go(job);
    if (job !== "writer" || !lj.writerIdle(note)) return note;
    // The writer had nothing it could do and left no row: the turn passes to the next owed job in this same pass.
    const next = lj.chooseLongJob({ ...f.owed, writer: false }, f.last);
    return next ? await go(next) : note;
  } catch (e) { const note = `long job · failed: ${lj.errorText(e, 120)}`; console.error(note); return note; }
}

const lapper = (now: () => number) => { const ms: Record<string, number> = {}; let t = now(); return { ms, lap: (k: string) => { ms[k] = now() - t; t = now(); } }; };
/** A held `digest` (a failed holds read counts as held: past issues must not be rewritten by mistake). */
export const digestHeld = async (db: Admin) => {
  const [{ heldJobs }, { holdNames }] = await Promise.all([import("../newsroom/passes.server"), import("../newsroom/passes")]);
  return heldJobs(db as never).then(h => h.some(x => holdNames("digest").includes(x.job))).catch(() => true);
};

export function longDeps(db: Admin): LongDeps {
  const start = async (job: LongJob, note: string) => (await import("./runs.server")).startRun(lj.LONG_RUN_JOB[job], { db, note });
  return {
    now: Date.now,
    needs: job => lj.needsMs(job, { digestCallMinMs: DIGEST_CALL_MIN, draftsRoomMs: DRAFTS_ROOM }),
    facts: async () => {
      const now = Date.now(), day = new Date(now).toISOString().slice(0, 10), weeks = lj.openDigestWeeks(now);
      const [{ writerOwed, writerPassDeps }, { draftsDue }, { callsOn }] = await Promise.all([import("../stories/writer-pass.server"), import("../newsroom/publisher.server"), import("../digest/writer.server")]);
      const [writer, runs, tasteRuns, texts, held, draftsHeld, due, fr] = await Promise.all([
        writerOwed(writerPassDeps(db as never)).catch(() => false),
        db.from("job_runs").select("id,at,job,phase,start_id,ok,note").in("job", Object.values(lj.LONG_RUN_JOB)).gte("at", new Date(now - 8 * 864e5).toISOString()).order("id", { ascending: false }).limit(300),
        // 6 Dec · the taste refresh's own rows, read apart: among the 300 newest long-job rows its "done" row fell out of sight after
        // four or five days, and the same forecast run was refreshed again (run 17: done Mon 30 Nov, started three more times Sat 5 Dec).
        db.from("job_runs").select("id,at,job,phase,start_id,ok,note").eq("job", lj.LONG_RUN_JOB.taste).gte("at", new Date(now - 8 * 864e5).toISOString()).order("id", { ascending: false }).limit(100),
        weeks.length ? db.from("digest_texts").select("week,passed,created_at,attempts,facts_hash,failures,log").in("week", weeks).order("created_at", { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null }),
        digestHeld(db),
        import("../newsroom/passes.server").then(m => m.isHeld(db as never, "drafts")).catch(() => true),
        draftsDue(db as never, now).catch(() => null),
        db.from("forecast_runs").select("id").eq("status", "ok").order("id", { ascending: false }).limit(1),
      ]);
      const rows = (runs.data ?? []) as LongRunRow[], tasteRun = (fr.data?.[0]?.id as number | undefined) ?? null;
      const digestRows = rows.filter(r => r.job === lj.LONG_RUN_JOB.digest && r.phase === "start" && !rows.some(f => f.start_id === r.id && lj.isNotRun(f.note)));
      const lastDigest = digestRows[0], metas = (texts.data ?? []) as never[];
      const owed: LongFacts["owed"] = {
        writer,
        digest: !runs.error && !texts.error && lj.digestOwed({ held, callsToday: callsOn(metas, day), unpassedWeeks: weeks.filter(w => !(texts.data ?? []).some(t => t.week === w && t.passed)).length, ranToday: digestRows.some(r => r.at.slice(0, 10) === day), lastRunAgoMs: lastDigest ? now - Date.parse(lastDigest.at) : null }),
        drafts: !!due && !draftsHeld,
        taste: !tasteRuns.error && !fr.error && lj.tasteOwed(lj.tasteFacts((tasteRuns.data ?? []) as LongRunRow[], tasteRun, now)),
      };
      return { owed, last: runs.error ? null : lj.lastLongJob(rows), tasteRun };
    },
    notRun: async (job, note, f) => { const r = await start(job, job === "taste" ? `run ${f.tasteRun}` : job); await r.finish(true, note); },
    run: {
      writer: async t0 => (await import("../stories/writer-pass.server")).runWriterPass(db as never, t0).then(r => (r.ran ? r.note : `${lj.WRITER_IDLE}${r.note}`)),
      digest: async (_t0, deadline) => {
        const run = await start("digest", "digest"), { ms, lap } = lapper(Date.now);
        try {
          const w = await import("../digest/writer.server");
          if (await digestHeld(db)) { const note = "digest-writer · held: job_hold on digest"; await run.finish(true, note, { ms }); return note; }
          const { jobs, known } = await w.digestJobs(); lap("load");
          // One call per pass: the call, its check and the stored version here; a failed check's next call (the plan's next model, with
          // the failures) comes in a later pass from the rows stored (spentOn / planFor).
          const r = await w.writeDigests(jobs, w.digestIO(db), known, { deadline, perPass: 1 }); lap("write");
          const passed = [...new Set(r.rows.filter(x => x.passed).map(x => x.week))];
          if (passed.length) { await w.writeIssueRecords(passed, "digest-writer"); lap("records"); }
          const note = r.calls ? `digest-writer · ${r.tried.join(", ")}: ${passed.length ? "passed" : "not passed"}, ${r.calls} call` : `digest-writer · no call (${r.skipped} skipped)`;
          await run.finish(true, note, { ms, weeks: jobs.map(j => j.week), tried: r.tried, calls: r.calls, skipped: r.skipped, failures: r.rows.flatMap(x => x.failures).slice(0, 8) });
          return note;
        } catch (e) { const note = `digest-writer · failed: ${lj.errorText(e, 120)}`; await run.finish(false, note, { ms }); return note; }
      },
      drafts: async (_t0, deadline) => {
        const run = await start("drafts", "drafts"), { ms, lap } = lapper(Date.now);
        try {
          const [{ runDraftsIfDue }, { isHeld }] = await Promise.all([import("../newsroom/publisher.server"), import("../newsroom/passes.server")]);
          const why = await runDraftsIfDue(db as never, { msLeft: deadline - Date.now(), held: () => isHeld(db as never, "drafts").catch(() => true) }); lap("drafts");
          const note = `drafts-pass · ${why ?? "not due, held or no room"}`;
          await run.finish(!/^call failed/.test(why ?? ""), note, { ms }); return note;
        } catch (e) { const note = `drafts-pass · failed: ${lj.errorText(e, 120)}`; await run.finish(false, note, { ms }); return note; }
      },
      taste: async (_t0, _deadline, f) => {
        const run = await start("taste", `run ${f.tasteRun}`), ms: Record<string, number> = {};
        try {
          const r = await (await import("../taste/refresh.server")).refreshTaste({ ms }) as Record<string, unknown>;
          const note = `taste-refresh · run ${f.tasteRun} done`;
          await run.finish(true, note, { ms, catalog: r["catalog"], usage: r["usage"], pairs: r["pairs"], colors: r["colors"], palettes: r["palettes"] }); return note;
        } catch (e) { const note = `taste-refresh · run ${f.tasteRun} failed: ${lj.errorText(e, 120)}`; await run.finish(false, note, { ms }); return note; }
      },
    },
  };
}
// The two minimums live with their jobs' modules (this module is itself loaded only after the answer).
import { DIGEST_CALL_MIN_MS as DIGEST_CALL_MIN } from "../digest/writer.server";
import { DRAFTS_ROOM_MS as DRAFTS_ROOM } from "../newsroom/publisher.server";
export const runLongJobPass = (db: Admin, t0: number) => runLongJob(longDeps(db), t0);
