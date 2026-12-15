// L2 · the wire follow-ups pass's I/O (rules in wire-followups.ts): the story build (its desk-job tail included) and the records sweep,
// between a start and a finish row in job_runs, one pass at a time. Service role only. Never throws.
// T1 · the start row is written before the answer; the work runs after it (handed to the host's waitUntil), so the caller's five-second
// limit no longer cuts the pass off. Without waitUntil (the dev server, tests) the work runs before the answer, as before.
import * as wf from "./wire-followups";
const underTest = () => typeof process !== "undefined" && !!process.env["VITEST"];
type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

export type StepResult = { step: wf.FollowupStep | "marked work"; ms: number; note: string | null; written?: Record<string, number> };
export type WireFollowupsRun = { ran: boolean; why: string; run_id: number | null; first: wf.FollowupStep | null; steps: StepResult[]; ms: number; mode?: "background" | "inline" };
type Deps = {
  build: (job: string, t0: number, limitMs: number, tailUntil?: number) => Promise<string | null>;
  sweep: (job: string, start: number, limitMs: number, force?: boolean, metas?: { key: string; computed_at: string }[], forceSince?: number) => Promise<{ written: string[]; retimed?: string[]; checked?: string[]; skipped: number; timed_out: boolean; errors: string[]; forced_left?: number } | null>;
  /** D1c · the stored pages past their limit or passing it before the next pass (with the times read, handed to the sweep). */
  urgent: () => Promise<{ keys: string[]; metas: { key: string; computed_at: string }[] | null }>;
  /** D1b · the story build is on hold (job_hold): it then takes a second or two, so it goes first and the sweep gets the rest. */
  held: () => Promise<boolean>;
  /** Story build room · the newest story-build finish row (a build owed goes first). */
  lastBuild: () => Promise<{ detail?: unknown } | null>;
  /** D1 Part 2 · what crawler posts marked out of date (its own share of the pass, before the build and the sweep). */
  marked: (deadline: number) => Promise<import("./marked-work.server").MarkedResult>;
  pause: (ms: number) => Promise<void>;
};
const DEPS: Deps = {
  build: async (job, t0, limitMs, tailUntil) => (await import("../stories/build.server")).afterJob(job, t0, { limitMs, ...(tailUntil ? { tailUntil } : {}) }),
  // Roadmap 3 part 2 · the pass is counted: its own meter, for this call only.
  sweep: async (job, start, limitMs, force, metas, forceSince) => (await import("../records/refresh.server")).refreshAfterJob(job, start, { limitMs, meter: (await import("../mcp/supabase")).newRequestMeter(), ...(forceSince !== undefined ? { forceSince } : force ? { force } : {}), ...(metas ? { metas } : {}) }),
  urgent: async () => {
    if (underTest()) return { keys: [], metas: null };
    const [{ recordMetas }, { sweepUrgent }] = await Promise.all([import("../records/store.server"), import("../records/records")]);
    const metas = await recordMetas();
    return { keys: sweepUrgent(metas, Date.now()), metas };
  },
  // Under test the pass's fakes never reach the live marks (job_runs and work_marks are the live record).
  marked: async deadline => (underTest() ? { note: "nothing marked", force: null, left: 0, errors: 0 } : (await import("./marked-work.server")).runMarkedWork(deadline)),
  pause: ms => (underTest() ? Promise.resolve() : new Promise(r => setTimeout(r, ms))),
  lastBuild: async () => {
    if (underTest()) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("job_runs").select("detail").eq("job", "story-build").eq("phase", "finish").order("id", { ascending: false }).limit(1);
    return (data?.[0] as { detail?: unknown } | undefined) ?? null;
  },
  held: async () => {
    if (underTest()) return false;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return (await import("../newsroom/passes.server")).isHeld(supabaseAdmin, "stories").catch(() => false);
  },
};

/** Checks that no pass is running, writes the start row and returns the work still to do (null when the pass does not run). */
export async function beginWireFollowups(db: Admin, o: { now?: () => number; deps?: Partial<Deps> } = {}): Promise<{ out: WireFollowupsRun; work: Promise<WireFollowupsRun> | null }> {
  const clock = o.now ?? Date.now, t0 = clock(), deps = { ...DEPS, ...o.deps };
  const out: WireFollowupsRun = { ran: false, why: "", run_id: null, first: null, steps: [], ms: 0 };
  try {
    // A run still going (a start row in the last two minutes with no finish row) is never doubled; the slot is unique besides.
    const open = await db.from("job_runs").select("id").eq("job", "wire-followups").eq("phase", "start").gte("at", new Date(t0 - wf.WIRE_FOLLOWUPS_STALE_MS).toISOString()).order("id", { ascending: false }).limit(3);
    // D1 Part 2 · like the story build's guard (dcd68ad), a start list that can't be read stands the pass down rather than risk two.
    if (open.error) { out.why = "runs unreadable; stood down"; return { out, work: null }; }
    if (open.data?.length) {
      const fin = await db.from("job_runs").select("start_id").eq("phase", "finish").in("start_id", open.data.map(x => x.id));
      const done = new Set((fin.data ?? []).map(x => x.start_id));
      if (open.data.some(x => !done.has(x.id))) { out.why = "another follow-ups pass is running"; return { out, work: null }; }
    }
    const [held, urgentRead, last] = await Promise.all([deps.held().catch(() => false), deps.urgent().catch(() => ({ keys: [] as string[], metas: null })), deps.lastBuild().catch(() => null)]);
    const urgent = urgentRead.keys.length > 0, owed = wf.buildOwed(last);
    const order = wf.stepOrder(t0, held, urgent, owed);
    const { startRun } = await import("./runs.server");
    const run = await startRun("wire-followups", { db, slot: wf.wireFollowupsSlot(t0), note: `${order.join(", ")}${owed ? " (build owed)" : ""}${urgent ? ` (urgent: ${urgentRead.keys.slice(0, 4).join(", ")})` : ""}` });
    if (run.slotTaken || run.id == null) { out.why = run.slotTaken ? "another pass took this slot" : "no start row"; return { out, work: null }; }
    out.ran = true; out.run_id = run.id; out.first = order[0]!; out.why = "started";
    const passEnd = t0 + wf.PASS_END_MS;
    const work = (async () => {
      const r: WireFollowupsRun = { ...out, steps: [] };
      const steps = (async () => {
        // D1 Part 2 · first the marked work (summaries, archive replays), inside its share; a pause between heavy steps.
        const { MARKS_STEP_MS, STEP_PAUSE_MS } = await import("./marks");
        const tm = clock(), m = await deps.marked(tm + MARKS_STEP_MS);
        if (m.note !== "nothing marked") r.steps.push({ step: "marked work", ms: clock() - tm, note: m.note });
        let force = m.force;
        for (const step of order) {
          await deps.pause(STEP_PAUSE_MS);
          const t = clock();
          if (step === "story build") {
            // D1c · first, the build and its tail stay inside the build's room so the sweep keeps its share (a quick build leaves its tail time).
            const note = await deps.build("wire", t0, wf.PASS_END_MS, step === order[0] ? t0 + wf.BUILD_ROOM_MS : undefined);
            r.steps.push({ step, ms: clock() - t, note: note ? note.replace(/^wire · /, "") : "skipped: too little time left" });
          } else {
            // Second, the sweep has whatever is left before the pass's end; first, it leaves the build its room.
            // 4 Dec · the forced sweep is handed over as its mark's time: what was last looked at before it is due once, over as many
            // passes as it takes (a whole forced sweep no longer fits one pass, and the mark had stood since 29 Nov).
            const since = force ? Date.parse(force.marked_at) : NaN;
            const s = await deps.sweep("wire", t, wf.sweepLimitMs(t0, t, step === order[0], held ? wf.HELD_BUILD_ROOM_MS : wf.BUILD_ROOM_MS, urgent), !!force, urgentRead.metas ?? undefined, Number.isFinite(since) ? since : undefined);
            // The mark is cleared when nothing forced is left (or, without a time, when the sweep finished whole); otherwise it stays for the next pass.
            if (force && s && wf.forcedSweepDone(s)) { await (await import("./marks.server")).clearMark(force).catch(() => undefined); force = null; }
            const by = s ? wf.writtenByKind(s.written) : {};
            r.steps.push({ step, ms: clock() - t, note: s ? `${wf.writtenLine(by)}${s.retimed?.length ? `, ${s.retimed.length} re-timed` : ""}${s.checked?.length ? `, ${s.checked.length} checked unchanged` : ""}${s.timed_out ? ", rest next pass" : ""}${s.errors.length ? `, ${s.errors.length} errors` : ""}` : "skipped: too little time left", written: by });
          }
        }
      })();
      try {
        // A step that overruns its own deadline is left behind at the pass's end, so the finish row is still written in the window.
        let stop: ReturnType<typeof setTimeout> | undefined;
        const inTime = await Promise.race([steps.then(() => true), new Promise<false>(res => { stop = setTimeout(() => res(false), Math.max(0, passEnd + wf.FINISH_GRACE_MS - clock())); })]).finally(() => clearTimeout(stop));
        steps.catch(() => {});
        r.ms = clock() - t0; r.why = inTime ? wf.followupsNote(r.steps) : `cut off at the pass end · ${wf.followupsNote(r.steps)}`;
        await run.finish(inTime, r.why, { first: r.first, steps: r.steps, cut_off: !inTime });
      } catch (e) {
        r.ms = clock() - t0; r.why = `failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`;
        await run.finish(false, r.why, { first: r.first, steps: r.steps });
      }
      return r;
    })();
    return { out, work };
  } catch (e) { out.why = `failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`; return { out, work: null }; }
}

/** The whole pass, waited on (tests and the inline fallback). */
export async function runWireFollowups(db: Admin, o: { now?: () => number; deps?: Partial<Deps> } = {}): Promise<WireFollowupsRun> {
  const { out, work } = await beginWireFollowups(db, o);
  return work ? { ...(await work), mode: "inline" } : out;
}

export type JobContext = { waitUntil?: (p: Promise<unknown>) => void };
/** The route: authenticate, check the body, write the start row, answer with the run id; the work runs after the answer when the host
 *  offers waitUntil, otherwise before it. */
export async function handleWireFollowups(request: Request, ctx: JobContext = {}): Promise<Response> {
  const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
  const authFailure = await authenticateCronRequest(request);
  if (authFailure) return authFailure;
  let body: unknown = null; try { body = await request.json(); } catch { /* invalid */ }
  if (!body || typeof body !== "object" || (body as { kind?: unknown }).kind !== "wire-followups") return Response.json({ error: "Expected {\"kind\":\"wire-followups\"}" }, { status: 400 });
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const headers = { "cache-control": "no-store" };
  // D1 Part 4 · a slow database: stand down at once ("skipped: database slow").
  const gate = await import("./gate.server"), why = await gate.standDown("wire-followups");
  if (why) return gate.stoodDown(why);
  const { out, work } = await beginWireFollowups(supabaseAdmin);
  if (!work) return Response.json({ ran: out.ran, why: out.why, run_id: out.run_id }, { headers });
  if (typeof ctx.waitUntil === "function") {
    try {
      ctx.waitUntil(work.catch(() => null));
      return Response.json({ ran: true, why: "started; finishing after this answer", run_id: out.run_id, first: out.first, mode: "background" }, { headers });
    } catch { /* fall back to inline */ }
  }
  const r = await work;
  return Response.json({ ran: r.ran, why: r.why, run_id: r.run_id, first: r.first, ms: r.ms, mode: "inline" }, { headers });
}
