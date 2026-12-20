// N4c · writing job runs (rules in runs.ts): a start row before the job's work, one finish row after. Writing a row never fails the job:
// a failed write is logged by name and the job carries on. Service role only.
import { runNote, type RunJob, type RunRow } from "./runs";
type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];
const underTest = () => typeof process !== "undefined" && !!process.env["VITEST"];
const admin = async (): Promise<Admin> => (await import("@/integrations/supabase/client.server")).supabaseAdmin;

export type RunHandle = { id: number | null; job: RunJob; t0: number; finish: (ok: boolean, note?: string | null, detail?: unknown) => Promise<void> };
/** Writes the start row (with an optional unique slot and items) and returns the handle that writes the finish row once. */
export async function startRun(job: RunJob, o: { note?: string | null; slot?: string; items?: string[]; db?: Admin } = {}): Promise<RunHandle & { slotTaken?: boolean }> {
  const t0 = Date.now();
  let id: number | null = null, slotTaken = false;
  // Never from the test suite: tests drive the job handlers with fakes, and job_runs is the live record (shared database).
  if (!o.db && underTest()) return { id: null, job, t0, finish: async () => {}, slotTaken };
  try {
    const db = o.db ?? await admin();
    const { data, error } = await db.from("job_runs").insert({ job, phase: "start", note: runNote(o.note), ...(o.slot ? { slot: o.slot } : {}), ...(o.items ? { items: o.items as never } : {}) }).select("id").single();
    if (error) { slotTaken = error.code === "23505"; if (!slotTaken) console.error("job run start failed", job, error.code); } else id = data?.id ?? null;
  } catch { console.error("job run start failed", job); }
  let done = false;
  const finish = async (ok: boolean, note?: string | null, detail?: unknown) => {
    if (done || id == null) return; done = true;
    try {
      const db = o.db ?? await admin();
      const { error } = await db.from("job_runs").insert({ job, phase: "finish", start_id: id, ok, ms: Math.max(0, Date.now() - t0), note: runNote(note), ...(detail !== undefined ? { detail: detail as never } : {}) });
      if (error) console.error("job run finish failed", job, error.code);
    } catch { console.error("job run finish failed", job); }
  };
  return { id, job, t0, finish, slotTaken };
}
/** Runs `work` between a start and a finish row; the finish row says whether it threw and the note `noteOf` makes of its result. */
export async function withRun<T>(job: RunJob, work: () => Promise<T>, noteOf: (r: T) => { ok?: boolean; note?: string | null; detail?: unknown } = () => ({}), start: { note?: string | null } = {}): Promise<T> {
  const h = await startRun(job, start);
  try { const r = await work(); const n = noteOf(r); await h.finish(n.ok ?? true, n.note ?? null, n.detail); return r; }
  catch (e) { await h.finish(false, e instanceof Error ? e.message.slice(0, 120) : "error"); throw e; }
}
/** No more blocks of 1,000 ids than this in one reading (a quarter of a million rows). Past it the OLDEST blocks are left out and it says so. */
export const RUN_BLOCKS_MAX = 250;
/** The last `days` of run rows (oldest first), for the health run and /desk.
 *
 *  20 Dec 2026 · read by blocks of ids, side by side, from the first row of the window to the newest row. It was read 1,000 rows a
 *  page in id order, one page after another, and stopped at 20,000 rows: by 20 Dec fourteen days held 32,029 rows, so the health run
 *  and the desk's job lines saw nothing newer than Tue 15 Dec (the OLDEST 20,000 were kept), and twenty requests in a row cost the
 *  health run about six of the fifteen seconds it is given. */
export async function loadRunRows(db: Admin, o: { days: number; now?: number }): Promise<RunRow[]> {
  const since = new Date((o.now ?? Date.now()) - o.days * 864e5).toISOString();
  const [lo, hi] = await Promise.all([
    db.from("job_runs").select("id").gte("at", since).order("id").limit(1),
    db.from("job_runs").select("id").order("id", { ascending: false }).limit(1),
  ]);
  if (lo.error || hi.error) throw new Error("job_runs_read_failed");
  const first = Number((lo.data ?? [])[0]?.id), last = Number((hi.data ?? [])[0]?.id);
  let out: RunRow[] = [];
  if (Number.isSafeInteger(first) && Number.isSafeInteger(last) && last >= first) {
    let starts: number[] = [];
    for (let a = first; a <= last; a += 1000) starts.push(a);
    if (starts.length > RUN_BLOCKS_MAX) { console.error("job runs: more blocks than one reading takes; the oldest are left out", starts.length); starts = starts.slice(-RUN_BLOCKS_MAX); }
    const { bounded } = await import("../stories/load-plan");
    const blocks = await bounded(starts, 6, async a => {
      const { data, error } = await db.from("job_runs").select("id,at,job,phase,start_id,ok,ms,note").gte("id", a).lt("id", a + 1000).gte("at", since).order("id").limit(1000);
      if (error) throw new Error("job_runs_read_failed");
      return (data ?? []) as RunRow[];
    });
    out = blocks.flat();
  }
  // N5 · rows a note marks as tests (the N4c test suite's three fake forecast runs) are left out of every reading; they stay stored.
  const { data: notes } = await db.from("job_run_notes").select("run_id").eq("test", true).limit(1000);
  const tests = new Set((notes ?? []).map(n => n.run_id));
  return tests.size ? out.filter(r => !tests.has(r.id)) : out;
}
