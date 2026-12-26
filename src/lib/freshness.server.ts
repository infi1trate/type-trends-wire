// Reads the facts behind freshness.ts from what is already stored, with the shared anonymous SELECT-only client:
// health_facts() (owner-rights facade), ingest_runs (ok rows are public), real forecast runs, job_steps, the newest story and crop.
// Cached per runtime for 60 s. Nothing here writes.
import { healthFactsResult } from "./health-facts.server";
import { supabaseAnon } from "./mcp/supabase";
import { healthFactsSchema } from "./health";
import { VANGUARD_RUN_PREFIX, followUpsFact, freshness, freshnessLine, wireOnTime, type FreshRow, type JobFact, type JobId } from "./freshness";
import { progress, type StepRow } from "./jobs/steps";
import { fetchRealRuns } from "./real-runs";
import { realRuns, type RunRef } from "./run-gap";
import { memo } from "./memo";
import { indicatorsHealthFacts } from "./indicators/read.server";

export type FreshnessPayload = { now: string; rows: FreshRow[]; line: { text: string; late: boolean }; wire_on_time: boolean; follow_ups: ReturnType<typeof progress> };
const fresh = memo(60_000, () => build());
export const loadFreshness = (): Promise<FreshnessPayload> => fresh();

// 26 Dec 2026 · on a new server instance the front page's top build sent 27 requests and 14 of them were these reads; the host sends
// six at a time for one incoming request, so the rest waited in line. `readOnce` asks the database for the same facts in one request
// (`freshness_facts`, security invoker: the anonymous role sees through it exactly the rows each table's own policy already shows,
// so nothing new is readable); `readEach` is the reads as they were, and `build` falls back to it when the function fails.
type Db = ReturnType<typeof supabaseAnon>;
type OkRow = { started_at: string; finished_at: string | null };
type Facts = [ReturnType<typeof healthFactsSchema.parse> | null, OkRow | null, OkRow | null, OkRow | null, RunRef[], StepRow[], string | null, string | null, string | null, { last_run_at: string | null; points: number } | null];
type OnceFacts = { health?: unknown; wire?: OkRow | null; gfonts?: OkRow | null; producthunt?: OkRow | null; ok_runs?: { id: number; computed_at: string; panel_step_id: number | null }[] | null; run_outputs?: (number | null)[] | null;
  job_steps?: StepRow[] | null; story_at?: string | null; crop_seen_at?: string | null; vanguard_at?: string | null; indicators?: { last_run_at: string | null; points: number } | null };

/** The ten values in one request. Throws when the function fails or does not answer an object. */
export async function readOnce(db: Db = supabaseAnon()): Promise<Facts> {
  // Named loosely so this compiles before and after the generated types know the function.
  const { data, error } = await (db as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }).rpc("freshness_facts", { vanguard_prefix: VANGUARD_RUN_PREFIX });
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("freshness_facts did not answer an object");
  const f = data as OnceFacts;
  const okRuns: RunRef[] = (f.ok_runs ?? []).map(r => ({ id: r.id, at: r.computed_at, step: r.panel_step_id ?? null }));
  return [
    healthFactsSchema.safeParse(f.health).data ?? null,
    f.wire ?? null, f.gfonts ?? null, f.producthunt ?? null,
    okRuns.length ? realRuns(okRuns, f.run_outputs ?? []) : [],
    (f.job_steps ?? []) as StepRow[],
    f.story_at ?? null, f.crop_seen_at ?? null, f.vanguard_at ?? null,
    { last_run_at: f.indicators?.last_run_at ?? null, points: f.indicators?.points ?? 0 },
  ];
}
/** The ten values as they were read before 26 Dec 2026: one request or more each. */
export async function readEach(db: Db = supabaseAnon()): Promise<Facts> {
  const lastOk = (job: string) => db.from("ingest_runs").select("started_at,finished_at").eq("job", job).order("started_at", { ascending: false }).limit(1).then(r => (r.data ?? [])[0] ?? null);
  return Promise.all([
    healthFactsResult().then(r => (r.error ? null : healthFactsSchema.safeParse(r.data).data ?? null)),
    lastOk("ingest-wire"), lastOk("ingest-gfonts"), lastOk("ingest-producthunt"),
    fetchRealRuns(db).catch(() => []),
    db.from("job_steps").select("*").order("queued_at", { ascending: false }).limit(60).then(r => (r.data ?? []) as StepRow[]),
    db.from("stories").select("created_at").order("created_at", { ascending: false }).limit(1).then(r => (r.data ?? [])[0]?.created_at ?? null),
    db.from("site_crops").select("last_seen_at").order("last_seen_at", { ascending: false }).limit(1).then(r => (r.data ?? [])[0]?.last_seen_at ?? null),
    // Vanguard runs are recognised by their run id prefix on the public snapshot rows (read-only).
    db.from("library_snapshots").select("received_at").eq("source", "live").like("run_id", `${VANGUARD_RUN_PREFIX}%`).order("received_at", { ascending: false }).limit(1).then(r => (r.data ?? [])[0]?.received_at ?? null, () => null),
    indicatorsHealthFacts().catch(() => null),
  ]);
}

/** Exported for the tests; pages call `loadFreshness`. */
export async function build(): Promise<FreshnessPayload> {
  const db = supabaseAnon(), now = Date.now();
  const [hf, wire, gfonts, ph, real, steps, story, crop, vanguard, ind] = await readOnce(db).catch(() => readEach(db));
  const ing = (key: string) => hf?.ingest[key] ?? {};
  const fact = (okRow: { started_at: string; finished_at: string | null } | null, key: string): JobFact => {
    const i = ing(key), ran = [okRow?.started_at ?? null, i.last_run_at ?? null].filter((x): x is string => !!x).sort().at(-1) ?? null;
    return { ran, finished: okRow?.finished_at ?? null, failing: i.last_ok === false };
  };
  const fullRun = (hf?.crawl_runs ?? []).filter(r => r.finished_at).sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""))[0];
  const runs = progress(steps), open = runs.filter(r => r.open.length).sort((a, b) => a.queued_at.localeCompare(b.queued_at))[0];
  const lastSteps = runs[0];
  const latestReal = real.at(-1) ?? null;
  const facts: Partial<Record<JobId, JobFact>> = {
    wire: fact(wire, "ingest-wire"),
    gfonts: fact(gfonts, "ingest-gfonts"),
    producthunt: { ...fact(ph, "ingest-producthunt"), dormant: ph ? null : "Waiting for a Product Hunt developer token" },
    library_ai: { ran: hf?.ai_jobs?.last_activity_at ?? null, finished: hf?.ai_jobs?.last_done_at ?? null, idle: !(hf?.ai_jobs?.pending ?? 0), waiting_since: (hf?.ai_jobs?.pending ?? 0) > 0 ? hf?.ai_jobs?.oldest_pending_at ?? null : null, dormant: hf?.ai_jobs?.paused ? "Paused by the owner" : null },
    library_check: { ran: hf?.library_check_at ?? null },
    vanguard: { ran: vanguard },
    library_full: { ran: hf?.library_full_at ?? null },
    crawl: { ran: fullRun?.started_at ?? null, finished: fullRun?.finished_at ?? null },
    crops: { ran: crop },
    discourse: { ran: hf?.bluesky_window_end ?? null },
    wayback: { ran: hf?.wayback_received_at ?? null },
    forecast: { ran: latestReal?.at ?? null, finished: latestReal?.at ?? null },
    follow_ups: followUpsFact({ forecastAt: latestReal?.at ?? null, queuedAt: lastSteps?.queued_at ?? null, finishedAt: lastSteps?.finished_at ?? null, openSince: open?.queued_at ?? null, failed: (lastSteps?.failed.length ?? 0) > 0 }),
    stories: { ran: story },
    digest: { ran: hf?.brief?.created_at ?? null },
    // Before the first daily post the job is not late, just not started.
    indicators: ind?.last_run_at ? { ran: ind.last_run_at, finished: ind.last_run_at, note: `${ind.points} points in the last run` } : { ran: null, dormant: "Collection has not started" },
  };
  const rows = freshness(facts, now);
  return { now: new Date(now).toISOString(), rows, line: freshnessLine(rows, now), wire_on_time: wireOnTime(rows), follow_ups: runs.slice(0, 3) };
}
