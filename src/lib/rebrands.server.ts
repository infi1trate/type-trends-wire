// Rebrand Desk reads (anonymous, SELECT-only) shared by F9 and the MCP `rebrands` tool; derived fields only, no page text or images.
import { supabaseAnon } from "./mcp/supabase";
import { buildRebrands, filterRebrands, rebrandCounts, wireMatch, WIRE_MATCH_DAYS, MEASURED_EVENT_TYPES, MAX_REBRAND_LIMIT, type Rebrand, type EventIn, type SideIn, type ForecastIn, type WireIn } from "./rebrands";
import { readerRunId } from "./real-runs";
import { memo } from "./memo";
import { stored } from "./records/store.server";
import { PROMO_COLS, promoTexts } from "./promo";
type Db = ReturnType<typeof supabaseAnon>;
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  // Three pages side by side (same pages, same order, no cap), because one after another the events and wire took over a second each.
  return (await import("./stories/load-plan")).pagesSideBySide<T>(page, 1000, 3, Number.POSITIVE_INFINITY);
}
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
/** Roadmap 3 · what the story build has already read and hands down (the same rows these reads return): every library_sites row in
 *  domain order, and the reader's run with its ok rows (null rows: this reads them itself). Other callers pass nothing. */
export type RebrandGiven = { sites?: Promise<{ domain: string; sector: string; name: string | null; active: boolean }[]>; run?: Promise<{ id: number; rows: ForecastIn[] | null }> };
type LoadOptions = { /** Roadmap 3 · the story build: ask through the database functions (each falls back to its chunked read), pages one after another. */ fn?: boolean; /** Leave the wire match out (the build matches the window's rebrands itself). */ noWire?: boolean; /** The sweep: the functions, with the pages of a paged read three side by side as before. */ wide?: boolean };
const sideOf = (r: Record<string, unknown>, t: Record<string, unknown> | null | undefined): SideIn => {
  const ok = t && !t["blocked_reason"] && !t["low_confidence"] && (typeof t["confidence"] !== "number" || t["confidence"] >= 0.4);
  return { id: r["id"] as number, captured_at: str(r["captured_at"]), h1: str(r["h1"]), body: str(r["body"]), theme: str(r["theme"]), bg: str(r["bg"]), accent: str(r["accent"]), palette: Array.isArray(r["palette"]) ? (r["palette"] as unknown[]).map(x => (typeof x === "string" ? x : x && typeof x === "object" ? (x as { hex?: unknown }).hex : null)).filter((x): x is string => typeof x === "string") : [], hero_media: str(r["hero_media"]), archive_url: str(r["archive_url"]), promo: promoTexts(r),
    tags: ok ? { hero_layout: str(t!["hero_layout"]), aesthetic: Array.isArray(t!["aesthetic"]) ? (t!["aesthetic"] as string[]) : [], tone: Array.isArray(t!["tone"]) ? (t!["tone"] as string[]) : [] } : null };
};
type Rpc = { rpc: (f: string, a: Record<string, unknown>) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const seq = async <T,>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) => (await import("./stories/load-plan")).pagesSideBySide<T>(page, 1000, 1, Number.POSITIVE_INFINITY);
async function sidesChunked(db: Db, ids: number[]): Promise<SideIn[]> {
  const snaps: SideIn[] = [];
  // Chunks are read four at a time (they were read one after another: about 4 s at 566 brands, the story build's slowest read) and
  // handled in chunk order, so `snaps` is the same list in the same order.
  const chunks: number[][] = []; for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
  const read = (chunk: number[]) => Promise.all([
      db.from("library_snapshots").select(`id,captured_at,h1:signals->type->rendered->h1->>family,body:signals->type->rendered->body->>family,theme:signals->color->>theme,bg:signals->color->>page_bg,accent:signals->color->>accent,palette:signals->color->palette,hero_media:signals->layout->>hero_media,archive_url:signals->archive->>wayback_url,${PROMO_COLS}`).in("id", chunk),
      db.from("library_tags").select("snapshot_id,tags").in("snapshot_id", chunk),
    ]);
  const got: Awaited<ReturnType<typeof read>>[] = [];
  for (let i = 0; i < chunks.length; i += 4) got.push(...await Promise.all(chunks.slice(i, i + 4).map(read)));
  for (const [s, tg] of got) {
    if (s.error || tg.error) throw s.error ?? tg.error;
    const tags = new Map((tg.data ?? []).map(t => [t.snapshot_id, t.tags as Record<string, unknown> | null]));
    for (const r of (s.data ?? []) as unknown as Record<string, unknown>[]) snaps.push(sideOf(r, tags.get(r["id"] as number)));
  }
  return snaps;
}
/** Roadmap 3 · the same sides from `story_build_sides`, a request per 1,000 captures. */
async function sidesByFn(db: Db, ids: number[]): Promise<SideIn[]> {
  // One row per capture id at most, so the pages are known beforehand and go side by side (integrity.server.ts, knownPages).
  const { knownPages, PAGES_AT_ONCE } = await import("./integrity.server"), { bounded } = await import("./stories/load-plan");
  const { v2First } = await import("./fn-v2");
  const pages = await v2First("story_build_sides", fn => bounded(knownPages(ids.length), PAGES_AT_ONCE, async f => {
    const { data, error } = await (db as unknown as Rpc).rpc(fn, { p_ids: ids }).order("id").range(f, f + 999);
    if (error) throw error;
    return (data ?? []) as Record<string, unknown>[];
  }));
  return pages.flat().map(r => sideOf(r, r["tags"] as Record<string, unknown> | null));
}
/** Roadmap 3 · which of the families these sides name are Google families (one request), instead of the whole catalogue. */
async function googleByFn(db: Db, snaps: SideIn[]): Promise<Set<string>> {
  const names = [...new Set(snaps.flatMap(s => [s.h1, s.body]).filter((x): x is string => !!x))];
  if (!names.length) return new Set();
  const { data, error } = await (db as unknown as Rpc).rpc("story_build_google_fonts", { p_families: names }).limit(1000);
  if (error) throw error;
  if ((data ?? []).length >= 1000) throw new Error("google_fonts_page_full");
  return new Set(((data ?? []) as { family: string }[]).map(f => f.family.toLowerCase()));
}
async function load(db: Db, given: RebrandGiven = {}, o: LoadOptions = {}): Promise<{ rows: Rebrand[]; data_through: string | null; partial?: true }> {
  const runP: Promise<{ id: number; rows: ForecastIn[] | null }> = given.run ?? readerRunId(db).then(id => ({ id, rows: null }));
  // `wide`: an archive change never has its check looked at (splitChecked passes it through), so only live changes are asked about;
  // the brand list is one page after another (three side by side asked for two pages that are not there).
  const pg = o.fn && !o.wide ? seq : all;
  const fontsAll = () => pg<{ family: string }>((f, t) => db.from("font_catalog").select("family").eq("source", "google").order("key").range(f, t) as never).then(fonts => new Set(fonts.map(f => f.family.toLowerCase())));
  const [rawEvents, sites, forecasts, wire, fontsEarly] = await Promise.all([
    pg<EventIn>((f, t) => db.from("library_events").select("id,domain,source,type,before,after,effective_at,detected_at,snapshot_id,prev_snapshot_id").in("type", [...MEASURED_EVENT_TYPES]).eq("page_type", "home").eq("viewport", "desktop").order("id").range(f, t) as never),
    given.sites ?? (o.wide ? seq : pg)<{ domain: string; sector: string; name: string | null; active: boolean }>((f, t) => db.from("library_sites").select("domain,sector,name,active").order("domain").range(f, t) as never),
    runP.then(run => run.rows ?? pg<ForecastIn>((f, t) => db.from("forecasts").select("dimension,value,scope,stage,status,current_share,momentum").eq("run_id", run.id).eq("status", "ok").order("dimension").order("value").order("scope").range(f, t) as never)),
    o.noWire ? [] as WireIn[] : pg<WireIn>((f, t) => db.from("wire_items").select("id,title,excerpt,url,source,source_kind,published_at").neq("source_kind", "alert").order("id").range(f, t) as never),
    o.fn ? null : fontsAll(),
  ]);
  // E2e: only the passing part of each live change counts toward an identity change (integrity.ts; fails closed).
  // I3b: rebrands only for brands tracked now.
  const active = new Set(sites.filter(s => s.active).map(s => s.domain)), mine = (rawEvents as (EventIn & { id: number })[]).filter(e => active.has(e.domain));
  const integrity = await import("./integrity.server");
  const byFn = o.fn ? await integrity.checksNow(db, (o.wide ? mine.filter(e => !e.source || e.source === "live") : mine).map(e => e.id), null).then(async c => ({ ...(await import("./integrity")).splitChecked(mine, integrity.appliedChecks(c)), failed: false }), () => null) : null;
  const checked = byFn ?? await integrity.checkedEvents(db, mine);
  const events = checked.tape;
  const ids = [...new Set(events.flatMap(e => [e.snapshot_id, e.prev_snapshot_id]).filter((x): x is number => x != null))];
  const snaps = (o.fn ? await sidesByFn(db, ids).catch(() => null) : null) ?? await sidesChunked(db, ids);
  const google = fontsEarly ?? await googleByFn(db, snaps).catch(() => fontsAll());
  const rows = buildRebrands({ events, sites, snapshots: snaps, forecasts, wire, google });
  // P2c · without the change checks every live rebrand is left out (fail closed); the result says so, so nothing keeps it as whole.
  return { rows, data_through: events.map(e => e.detected_at).sort().at(-1) ?? null, ...(checked.failed ? { partial: true as const } : {}) };
}
/** Roadmap 3 · the story build's rebrands: the live ones, without their wire match (`withWireMatch` adds it for the window's rows), so
 *  the result depends only on changes, checks, captures, tags, sites, fonts and the run, and can be stored between builds.
 *  `plain`: the chunked reads only. `partial`: the change checks could not be read (never stored). */
export async function liveRebrandsForBuild(o: { meter?: import("./mcp/supabase").RequestMeter; given?: RebrandGiven; plain?: boolean } = {}): Promise<{ rows: Rebrand[]; partial?: true }> {
  const r = await (await import("./memo")).withRetry(() => load(supabaseAnon(o.meter ? { meter: o.meter } : {}), o.given, { fn: !o.plain, noWire: true }));
  return { rows: r.rows.filter(x => x.source === "live"), ...(r.partial ? { partial: true as const } : {}) };
}
/** The wire match of these rebrands, from the wire published within the match window of their confirmations (one read, 1,000 rows a
 *  request): the same item `buildRebrands` picks from the whole wire, because it only ever looks inside that window. */
export async function withWireMatch(db: Db, rows: Rebrand[]): Promise<Rebrand[]> {
  if (!rows.length) return rows;
  const ts = rows.map(r => Date.parse(r.confirmed_at)), pad = (WIRE_MATCH_DAYS + 1) * 864e5;
  const wire = await seq<WireIn>((f, t) => db.from("wire_items").select("id,title,excerpt,url,source,source_kind,published_at").neq("source_kind", "alert").gte("published_at", new Date(Math.min(...ts) - pad).toISOString()).lte("published_at", new Date(Math.max(...ts) + pad).toISOString()).order("id").range(f, t) as never);
  return rows.map(r => ({ ...r, wire: wireMatch(r.domain, r.name, r.confirmed_at, wire) }));
}
const CACHE_MS = 10 * 60_000;
const rows = memo(CACHE_MS, () => load(supabaseAnon()));
/** `meter` (the story build's): the load's requests are counted on it. A fresh memo value is still used as before; otherwise the build
 *  loads with its own metered client (same reads, same one retry), so no other caller's requests are ever counted. */
export const rebrandRows = async (o: { meter?: import("./mcp/supabase").RequestMeter; given?: RebrandGiven } = {}): Promise<{ rows: Rebrand[]; data_through: string | null }> =>
  o.meter ? rows.peek() ?? (await import("./memo")).withRetry(() => load(supabaseAnon({ meter: o.meter! }), o.given)) : rows();
/** Rebrands for public pages: the precomputed record (rewritten by the scheduled sweeper), else the live load. The story build keeps
 * reading `rebrandRows` live so a new rebrand is never held back by a record's age. */
export const readerRebrands = stored("rebrands", () => sweepLoad(), { ttl: CACHE_MS });
/** Roadmap 3 · the record's compute asks as the story build does: the checks, sides and Google families through the database's
 *  functions (each with its chunked read as the fallback) and the reader run's rows from the copy this server keeps (the same ok rows;
 *  read here when that copy cannot be had). The whole wire and every measured change are still read, so the list, its wire matches and
 *  `partial` are what the chunked load gives; when the new load fails altogether, the chunked load runs. */
export async function sweepLoad(o: { plain?: boolean } = {}): Promise<{ rows: Rebrand[]; data_through: string | null; partial?: true }> {
  const db = supabaseAnon();
  if (o.plain) return load(db);
  const run = readerRunId(db).then(async id => ({ id, rows: await import("./forecast-rows.server").then(m => m.forecastRunRows(id)).then(rows => rows.filter(r => r.status === "ok").map((r): ForecastIn => ({ dimension: r.dimension, value: r.value, scope: r.scope, stage: r.stage, status: r.status, current_share: r.current_share, momentum: r.momentum })), () => null) }));
  return load(db, { run }, { fn: true, wide: true }).catch(() => load(db));
}
export type RebrandFilter = { sector?: string | undefined; source?: "live" | "archive" | undefined; year?: number | undefined; since?: string | undefined; limit?: number | undefined; offset?: number | undefined };
export async function rebrands(f: RebrandFilter, maxLimit = 200) {
  const { rows, data_through } = await readerRebrands();
  const scoped = filterRebrands(rows, f), limit = Math.min(Math.max(f.limit ?? 25, 1), maxLimit), offset = Math.max(f.offset ?? 0, 0);
  const years = [...new Set(rows.map(r => Number(r.confirmed_at.slice(0, 4))))].sort((a, b) => b - a);
  return { counts: rebrandCounts(rows), filtered: { ...rebrandCounts(scoped), total: scoped.length }, years, data_through, offset, limit, rows: scoped.slice(offset, offset + limit) };
}
export const MCP_REBRAND_LIMIT = MAX_REBRAND_LIMIT;
