/** R2a · loads readiness from stored rows and performs the one dated panel step. Pure rules live in panel.ts. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { AFTER_FORECAST_NOTE, markedAt, notReadyByReason, onboarding, panelInvariantProblems, panelRecordKey, planPanelStep, quarterOf, readiness, PANEL_RECOMPUTE_TOPICS, type NotReadyGroup, type PanelSite, type PanelStepPlan } from "./panel";
type Admin = SupabaseClient<Database>;

/** A capture reads clearly when it carries measured type or colour and no blocked reason. */
export function wellRead(signals: unknown): boolean {
  const s = (signals ?? {}) as Record<string, unknown>;
  if (s["blocked"] || s["blocked_reason"]) return false;
  return !!(s["type"] || s["color"] || s["colors"] || s["palette"]);
}

type SiteRow = PanelSite & { category: string | null; subcategory: string | null };
/** Every library row, paged (PostgREST answers at most 1,000 rows a request). */
export async function loadSites(db: Admin): Promise<SiteRow[]> {
  const out: SiteRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("library_sites").select("domain,sector,active,onboarding,panel_since,category,subcategory").order("domain").range(from, from + 999);
    if (error) throw new Error("panel_sites_read_failed");
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

export type Waiting = { domain: string; sector: string; missing: string[] };
/** How many onboarding brands are read at once (two small requests a brand). */
export const READINESS_AT_ONCE = 8;
/** How many captures' whole readings one request asks for (only each brand's newest live capture is read whole). */
export const READINESS_READINGS_A_REQUEST = 60;
/** Readiness of every onboarding brand.
 *
 *  21 Dec 2026 · it read one brand after another, and for each brand every home capture WITH its whole reading: 181 brands, 3,436
 *  captures, 53 MB of JSON and about 19 s a time, on every fresh server asked for the health page (about 78 whole passes and 14,084
 *  such requests in five days) and in the newsroom's health run, which is given 15 s and so was cut off most days. The rules need
 *  three things only: each capture's source and time, an archive copy's quarter, and whether the NEWEST live capture reads clearly.
 *  So each brand's captures are read without their readings (the quarter is asked for by path), eight brands at a time, and then
 *  only each brand's newest live capture is read whole, sixty a request. Same rules (`readiness`, `wellRead`), same answer, same
 *  order; held against the old body in panel-readiness-narrow.test.ts. A capture that vanished between the two reads counts as
 *  not clearly read: never as ready. */
export async function readinessReport(db: Admin, sites: readonly PanelSite[], now = new Date()): Promise<{ ready: Set<string>; waiting: Waiting[] }> {
  const ready = new Set<string>(), waiting: Waiting[] = [];
  const brands = sites.filter(onboarding);
  const { bounded } = await import("./stories/load-plan");
  type Cap = { id: number; source: string; captured_at: string; quarter: unknown };
  const read = await bounded(brands, READINESS_AT_ONCE, async s => {
    const [snaps, gaps] = await Promise.all([
      db.from("library_snapshots").select("id,source,captured_at,quarter:signals->archive->quarter").eq("domain", s.domain).eq("page_type", "home").eq("viewport", "desktop").order("captured_at").range(0, 999),
      db.from("library_archive_gaps").select("quarter").eq("domain", s.domain).range(0, 199),
    ]);
    if (snaps.error || gaps.error) throw new Error("panel_readiness_read_failed");
    return { rows: (snaps.data ?? []) as unknown as Cap[], gaps: (gaps.data ?? []).map(g => g.quarter) };
  });
  const newestLive = read.map(r => r.rows.filter(x => x.source === "live").at(-1) ?? null);
  const ids = newestLive.flatMap(x => (x ? [x.id] : [])), groups: number[][] = [];
  for (let i = 0; i < ids.length; i += READINESS_READINGS_A_REQUEST) groups.push(ids.slice(i, i + READINESS_READINGS_A_REQUEST));
  const readings = new Map<number, unknown>();
  for (const got of await bounded(groups, 3, async g => {
    const { data, error } = await db.from("library_snapshots").select("id,signals").in("id", g);
    if (error) throw new Error("panel_readiness_read_failed");
    return (data ?? []) as { id: number; signals: unknown }[];
  })) for (const r of got) readings.set(Number(r.id), r.signals);
  brands.forEach((s, i) => {
    const rows = read[i]!.rows, live = rows.filter(r => r.source === "live"), last = newestLive[i];
    const archiveQuarters = new Set(rows.filter(r => r.source !== "live").map(r => (typeof r.quarter === "string" ? r.quarter : quarterOf(r.captured_at))));
    const r = readiness({ liveHomeCaptures: live.map(x => x.captured_at), archiveQuarters, gapQuarters: new Set(read[i]!.gaps), latestWellRead: !!last && readings.has(Number(last.id)) && wellRead(readings.get(Number(last.id))) }, now);
    if (r.ready) ready.add(s.domain); else waiting.push({ domain: s.domain, sector: s.sector, missing: r.missing });
  });
  return { ready, waiting };
}
export async function readyDomains(db: Admin, sites: readonly PanelSite[], now = new Date()): Promise<Set<string>> {
  return (await readinessReport(db, sites, now)).ready;
}

export type DryStep = { dry: true; joining: string[]; by_sector: Record<string, number>; brands_before: number; brands_after: number; not_ready: Waiting[]; /** R2b · for the desk log detail. */ not_ready_by_reason: NotReadyGroup[] };
/** The door's panel_step: every ready brand joins at once (one statement), the step is recorded and the full recompute is marked.
 *  { dry: true } answers who would join and who is not ready, and writes nothing. */
export async function runPanelStep(db: Admin, who: string, now = new Date(), opts: { dry?: boolean } = {}): Promise<{ step: PanelStepPlan; records?: { marked: string[]; failed: boolean }; note?: string } | { refused: string } | DryStep> {
  const sites = await loadSites(db);
  const { ready, waiting } = await readinessReport(db, sites, now);
  const plan = planPanelStep(sites, ready, now.toISOString());
  if (opts.dry) {
    const before = sites.filter(s => s.active === true && s.panel_since).length;
    return { dry: true, joining: plan?.domains ?? [], by_sector: plan?.by_sector ?? {}, brands_before: before, brands_after: plan?.brands_after ?? before, not_ready: waiting, not_ready_by_reason: notReadyByReason(waiting) };
  }
  if (!plan || plan.domains.length < 1) return { refused: "No onboarding brand is ready to join the panel." };
  // One statement: active, not onboarding, dated. library_sites_mark_upd marks their history for recompute (active changed).
  const { error } = await db.from("library_sites").update({ active: true, onboarding: false, panel_since: plan.at }).in("domain", plan.domains).eq("onboarding", true).is("panel_since", null);
  if (error) throw new Error("panel_step_update_failed");
  const { error: e2 } = await db.from("panel_steps").insert({ at: plan.at, brands_before: plan.brands_before, brands_after: plan.brands_after, by_sector: plan.by_sector, who, domains: plan.domains });
  if (e2) throw new Error("panel_step_insert_failed");
  await db.from("work_marks").upsert(PANEL_RECOMPUTE_TOPICS.map(topic => ({ topic, marked_at: plan.at, done_at: null })));
  // R2b · mark the stored brand lists and counts so the records sweep rebuilds them at its next pass (no new job).
  const records = await markPanelRecords(db, now.getTime()).catch(() => ({ marked: [] as string[], failed: true }));
  return { step: plan, records, note: AFTER_FORECAST_NOTE };
}

/** Backdates the last build and last check of every stored record that lists or counts brands, to just past its interval. */
export async function markPanelRecords(db: Admin, now: number): Promise<{ marked: string[]; failed: boolean }> {
  const { everyOf } = await import("./records/records");
  const keys: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("read_records").select("key").order("key").range(from, from + 999);
    if (error) throw new Error("panel_records_read_failed");
    keys.push(...(data ?? []).map(r => r.key).filter(panelRecordKey));
    if ((data ?? []).length < 1000) break;
  }
  let failed = false;
  for (const key of keys) {
    const at = markedAt(everyOf(key), now);
    const [a, b] = await Promise.all([db.from("read_records").update({ computed_at: at }).eq("key", key), db.from("read_record_checks").update({ checked_at: at }).eq("key", key)]);
    if (a.error || b.error) failed = true;
  }
  return { marked: keys, failed };
}

export type PanelFacts = { panel: number; onboarding: number; ready: number; unfiled: number; last_step: { at: string; brands_before: number; brands_after: number } | null; invariant: string[] };
export async function panelFacts(db: Admin): Promise<PanelFacts> {
  const { classificationProblem } = await import("./categories");
  const sites = await loadSites(db);
  const [ready, { data: steps }] = await Promise.all([readyDomains(db, sites), db.from("panel_steps").select("at,brands_before,brands_after").order("at", { ascending: false }).limit(1)]);
  const counted = sites.filter(s => s.active === true || s.onboarding === true);
  return {
    panel: sites.filter(s => s.active === true).length, onboarding: sites.filter(onboarding).length, ready: ready.size,
    unfiled: counted.filter(s => classificationProblem(s)).length, last_step: steps?.[0] ?? null, invariant: panelInvariantProblems(sites),
  };
}
