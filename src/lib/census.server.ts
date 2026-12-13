// Census I/O (census.ts is the rule). `censusInput` reads the last eight days of live desktop home captures anonymously (headline source,
// headline and button labels by JSON path) and the stored counts behind published census stories; `recordCensus` appends the count a
// census story runs on (insert-only census_counts, service role) before the story itself is stored.
import type { supabaseAnon } from "./mcp/supabase";
import { CENSUS_DAYS, censusStoryOf, type CensusCapture, type CensusInput, type CensusRow } from "./census";

type Db = ReturnType<typeof supabaseAnon>;
type Row = { id: number; domain: string; captured_at: string; src: string | null; h1: string | null; ctas: unknown };
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** 6 Dec 2026 · read as id slices side by side (taste/store.server `pagesById`), not as pages one after another: at 2,852 captures in
 *  the window this read and the surfaces read beside it were three and four requests in a row, each pulling JSON out of a thousand
 *  measured records, and at 5.5 s on average they were the longest part of the story build's load. Same rows, same order (by id). */
export async function censusCaptures(db: Db, now: number): Promise<CensusCapture[]> {
  const since = new Date(now - CENSUS_DAYS * 864e5).toISOString(), until = new Date(now).toISOString();
  const { pagesById, idBounds } = await import("./taste/store.server");
  const q = (cols: string) => db.from("library_snapshots").select(cols).eq("source", "live").eq("page_type", "home").eq("viewport", "desktop").gte("captured_at", since).lte("captured_at", until);
  const rows = await pagesById<Row>(idBounds(() => q("id")),
    (lo, hi, from, to) => q("id,domain,captured_at,src:signals->layout->>headline_source,h1:signals->lexicon->>h1,ctas:signals->lexicon->ctas").gte("id", lo).lt("id", hi).order("id").range(from, to) as never,
    (a, b) => a.id - b.id, 1000);
  return rows.map(r => ({ id: r.id, domain: r.domain, at: r.captured_at, source: r.src ?? null, h1: r.h1 ?? null, ctas: strings(r.ctas) }));
}
/** Stored counts whose census story is stored and still published (a count recorded for a story that never landed, or was retired, is not a run). */
export async function censusHistory(db: Db): Promise<CensusInput["history"]> {
  const { data, error } = await db.from("census_counts").select("census_key,day,count,base,story_id,created_at").order("id").limit(1000);
  if (error) throw error;
  const rows = (data ?? []) as unknown as (Pick<CensusRow, "census_key" | "day" | "count" | "base" | "story_id"> & { created_at: string | null })[];
  // E2h: a recount row (`<story id>#recount:…`) belongs to its story, and as the later row it is the count the next census compares with.
  const ids = [...new Set(rows.map(r => censusStoryOf(r.story_id)))];
  if (!ids.length) return [];
  const [st, ed] = await Promise.all([db.from("stories").select("id,status").in("id", ids), db.from("story_edits").select("id,story_id,action,at").in("story_id", ids).order("id")]);
  if (st.error || ed.error) throw st.error ?? ed.error;
  const state = new Map((st.data ?? []).map(s => [s.id as string, s.status as string]));
  for (const e of [...(ed.data ?? [])].sort((a, b) => String(a.at).localeCompare(String(b.at)) || Number(a.id) - Number(b.id))) {
    if (e.action === "kill") state.set(e.story_id as string, "killed"); else if (e.action === "restore" || e.action === "pin") state.set(e.story_id as string, "published");
  }
  return rows.filter(r => state.get(censusStoryOf(r.story_id)) === "published").map(r => ({ census_key: r.census_key, day: r.day, count: r.count, base: r.base, at: r.created_at ?? null }));
}
/** R2c · when the panel last grew: the newest panel_since among panel brands. A read that fails throws, so the build makes no census
 *  that pass (build.server catches censusInput) instead of one that compares across a growth it could not see. */
export async function panelGrewAtOf(db: Db): Promise<string | null> {
  const { data, error } = await db.from("library_sites").select("panel_since").eq("active", true).not("panel_since", "is", null).order("panel_since", { ascending: false }).limit(1);
  if (error) throw error;
  return ((data ?? [])[0] as { panel_since?: string | null } | undefined)?.panel_since ?? null;
}
/** Roadmap 3 · the same answer from library_sites rows already read (the story build): the newest panel_since among active panel brands.
 *  Times compare by instant, then by their text (the same instant to the millisecond: the longer fraction is the later). Pure. */
export function panelGrewAtFrom(sites: readonly { active: boolean; panel_since: string | null }[]): string | null {
  let best: string | null = null;
  for (const s of sites) {
    if (!s.active || s.panel_since == null) continue;
    if (best == null) { best = s.panel_since; continue; }
    const a = Date.parse(s.panel_since), b = Date.parse(best);
    if (a > b || (a === b && s.panel_since > best)) best = s.panel_since;
  }
  return best;
}
export async function censusInput(db: Db, now: number, given: { sites?: Promise<{ active: boolean; panel_since: string | null }[]> } = {}): Promise<CensusInput> {
  const [captures, history, surfaces, panelGrewAt] = await Promise.all([censusCaptures(db, now), censusHistory(db),
    import("./surfaces.server").then(m => m.surfaceCaptures({ pages: ["home", "product"], days: CENSUS_DAYS, now })).catch(() => undefined), given.sites ? given.sites.then(panelGrewAtFrom) : panelGrewAtOf(db)]);
  return { captures, history, panelGrewAt, ...(surfaces ? { surfaces } : {}) };
}
/** Append the counts census stories run on (one row per story; a retry of the same story is ignored). */
export async function recordCensus(admin: Db, rows: CensusRow[]): Promise<number> {
  if (!rows.length) return 0;
  const { data, error } = await admin.from("census_counts").upsert(rows as never, { onConflict: "story_id", ignoreDuplicates: true }).select("id");
  if (error) throw new Error("census_counts_insert_failed");
  return data?.length ?? 0;
}
