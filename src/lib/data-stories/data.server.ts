// Loads what studies draw from: anonymous SELECT-only reads of public tables and views, cached. No writes, no AI. E4: measured changes
// go through the story engine's truth rules (truth.ts: carousel, studio, integrity) before any study counts them.
import { countedPart, supabaseAnon } from "../mcp/supabase";
import type { CaptureRaw } from "./templates/frames";
import type { DataInput, EventRow, HistRow, SiteInfo, SnapMeta } from "./series";
import { MEASURED_EVENT_TYPES } from "../rebrands";
import type { CropRow } from "../crops";
import { memo, memoBy } from "../memo";
import { chunked, pooled } from "../pooled";
import { MUSEUM_SHOWN } from "../site";
import { panelHistoryRows as historyRows } from "../history.server";
import { truthEvents, type RawEvent } from "./truth";

type Db = ReturnType<typeof supabaseAnon>;
async function pages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, size = 1000) {
  const out: T[] = [];
  for (let from = 0; ; from += size) { const { data, error } = await page(from, from + size - 1); if (error) throw error; out.push(...(data ?? [])); if (!data || data.length < size) break; }
  return out;
}
export const HIST = "domain,quarter,captured_at,source,now,snapshot_id,sector,h1_family,body_family,theme,accent,page_bg,whitespace_ratio,hero_media,cta_radius_bucket,css_features,frameworks,webfont,h1_tracking,ai_tags,h1_size_px";
const paletteOf = (v: unknown) => (Array.isArray(v) ? v : []).map(p => { const r = (p && typeof p === "object" ? p : {}) as Record<string, unknown>; return { hex: typeof r["hex"] === "string" ? r["hex"] : "", share: typeof r["share"] === "number" ? r["share"] : 0 }; }).filter(p => /^#[0-9a-f]{6}$/i.test(p.hex));

/** Snapshot ids per request, and requests at once (until 6 Dec 2026 the chunks were read one after another: one request per 150 history rows, in a row). */
export const SNAP_CHUNK = 150, SNAP_AT_ONCE = 6;
async function snapMeta(db: Db, ids: number[]): Promise<SnapMeta[]> {
  const parts = await pooled(chunked(ids, SNAP_CHUNK), SNAP_AT_ONCE, async part => {
    const { data, error } = await db.from("library_snapshots").select("id,sk:signals->skeleton->0,palette:signals->color->palette").in("id", part);
    if (error) throw error;
    return ((data ?? []) as unknown as { id: number; sk: unknown; palette: unknown }[]).map(r => ({ id: r.id, skeleton: r.sk != null, palette: paletteOf(r.palette) }));
  });
  return parts.flat();
}
/** How long the last load on this server took, by part (ms), and how much it read: the sweep's run row carries it, so the slow part is
 *  read from job_runs instead of guessed. */
export type InputLoad = { at: number; ms: Record<string, number>; rows: Record<string, number>; /** Roadmap 3 part 2 · requests per part and their summed header ms, when the load ran inside a counted call (the sweep). */ reqs?: Record<string, number>; req_ms?: Record<string, number> };
let lastLoad: InputLoad | undefined;
export const dataInputLoad = (): InputLoad | undefined => lastLoad;
async function load(): Promise<DataInput> {
  const db = supabaseAnon(), ms: Record<string, number> = {}, t0 = Date.now();
  // Each part runs under its own count (mcp/supabase.ts `countedPart`: nothing is counted unless the caller opened a meter's scope).
  const count = { reqs: {} as Record<string, number>, req_ms: {} as Record<string, number> };
  const part = <T>(name: string, f: () => PromiseLike<T>): Promise<T> => countedPart(name, count, f);
  const timed = <T>(name: string, f: () => PromiseLike<T>): Promise<T> => part(name, f).finally(() => { ms[name] = Date.now() - t0; });
  const { readerRunId } = await import("../real-runs");
  const [sites, history, events, runId, crops, signals, stamps] = await Promise.all([
    part("sites", () => pages<SiteInfo>((f, t) => db.from("library_sites").select("domain,name,sector,active").order("domain").range(f, t) as never)),
    timed("history", () => historyRows<HistRow>(db, HIST)),
    timed("events", () => pages<{ id: number; domain: string; type: string; source: string; effective_at: string | null; detected_at: string | null; snapshot_id: number | null; prev_snapshot_id: number | null; before: unknown; after: unknown }>((f, t) => db.from("library_events").select("id,domain,type,source,effective_at,detected_at,snapshot_id,prev_snapshot_id,before,after").eq("page_type", "home").eq("viewport", "desktop").in("type", [...MEASURED_EVENT_TYPES]).order("id").range(f, t) as never)),
    part("run", () => readerRunId(db).catch(() => null)),
    timed("crops", () => import("../read.server").then(m => m.allCrops()).catch(() => [] as CropRow[])),
    timed("signals", () => import("../signals.server").then(m => m.latestSignals("all")).catch(() => null)),
    timed("stamps", () => pages<{ domain: string; captured_at: string; source: string }>((f, t) => db.from("library_snapshots").select("domain,captured_at,source").eq("page_type", "home").eq("viewport", "desktop").order("id").range(f, t) as never)),
  ]);
  const t1 = Date.now(), snapIds = [...new Set(history.map(r => r.snapshot_id).filter((x): x is number => x != null))];
  const [snaps, rebrands] = await Promise.all([
    part("snaps", () => snapMeta(db, snapIds)).finally(() => { ms["snaps"] = Date.now() - t1; }),
    part("rebrands", () => import("../rebrands.server").then(m => m.readerRebrands()).then(r => r.rows.map(x => ({ id: x.id, domain: x.domain, at: x.confirmed_at, source: x.source }))).catch(() => [])).finally(() => { ms["rebrands"] = Date.now() - t1; }),
  ]);
  const t2 = Date.now();
  const raw = events.flatMap(e => { const at = e.effective_at ?? e.detected_at; return at ? [{ id: e.id, domain: e.domain, type: e.type, source: e.source, at, snapshot_id: e.snapshot_id, prev_snapshot_id: e.prev_snapshot_id, before: e.before, after: e.after }] : []; });
  // I3b: a study counts changes of brands tracked now only.
  const tracked = new Set(sites.filter(s => s.active).map(s => s.domain));
  const ev: EventRow[] = await part("truth", () => truthful(db, raw.filter(e => tracked.has(e.domain)), sites));
  const t3 = Date.now();
  // 6 Dec · the museum's input is read only while MUSEUM_SHOWN is on, as the icons' is: withheld, no study, index row or view reads it
  // (registry `withheld` stands before every use), and it was the longest part of this load by far: 11.4 s of 15.0 s at 11:46 am,
  // nearly all of it `allBrandPalettes` paging through every live home capture (7,643 rows, eight requests in a row, a page more
  // each week). Before the museum goes on, that read has to be made cheap (art/read.server.ts).
  const [art, icons] = await Promise.all([
    MUSEUM_SHOWN ? part("museum", () => museumInput(sites).catch(() => undefined)).finally(() => { ms["museum"] = Date.now() - t3; }) : undefined,
    part("icons", () => iconsInput().catch(() => undefined)).finally(() => { ms["icons"] = Date.now() - t3; }),
  ]);
  ms["first"] = t1 - t0; ms["truth"] = t3 - t2; ms["art"] = Date.now() - t3; ms["all"] = Date.now() - t0;
  lastLoad = { at: Date.now(), ms, rows: { sites: sites.length, history: history.length, snaps: snapIds.length, events: events.length, stamps: stamps.length }, ...(Object.keys(count.reqs).length ? count : {}) };
  return { ...(art ? { art } : {}), ...(icons?.length ? { icons } : {}), now: Date.now(), sites, history, snaps, captures: stamps.map(c => ({ domain: c.domain, at: c.captured_at, source: c.source })), events: ev, rebrands, crops, runId: typeof runId === "number" && runId >= 0 ? runId : null,
    headline: (signals?.signals ?? []).filter(s => s.tier === "headline").map(s => ({ key: s.key, name: s.name })) };
}
/** E4 · the changes a study may count (truth.ts), with the carousel flags and integrity verdicts read anonymously. */
async function truthful(db: Db, raw: RawEvent[], sites: SiteInfo[]): Promise<EventRow[]> {
  const [{ carouselSnapshots }, { latestChecks }] = await Promise.all([import("../carousel.server"), import("../integrity.server")]);
  const [carousel, checks] = await Promise.all([
    carouselSnapshots(db, raw.flatMap(e => [e.snapshot_id, e.prev_snapshot_id])).catch(() => new Set<number>()),
    latestChecks(db, raw.filter(e => e.source === "live").map(e => e.id)).catch(() => null),
  ]);
  const sector = new Map(sites.map(s => [s.domain, s.sector]));
  return truthEvents(raw, { carousel, checks, sectorOf: d => sector.get(d) ?? null })
    .map(e => ({ id: e.id, domain: e.domain, type: e.type, source: e.source, at: e.at, snapshot_id: e.snapshot_id, ...(e.seen ? { seen: e.seen } : {}) }));
}
/** W3a · the museum study's input: stored works (anonymous, not removed) and, only once they clear the line, every active brand's newest palette. */
async function museumInput(sites: SiteInfo[]): Promise<import("./museum").ArtInput | undefined> {
  const { storedArt, allBrandPalettes } = await import("../art/read.server");
  const a = await storedArt();
  if (!a.works.length) return undefined;
  const through = (await supabaseAnon().from("art_works").select("last_seen").order("last_seen", { ascending: false }).limit(1)).data?.[0]?.last_seen ?? null;
  return { works: a.works, brands: a.ready ? await allBrandPalettes(sites) : [], through };
}
/** W3d · the icon study's input: the newest stored week (removed apps left out), read only while ICONS_SHOWN is on, because the study
 *  does not exist for readers otherwise and the table is service-role only. */
async function iconsInput(): Promise<import("../icons/measure").IconIn[] | undefined> {
  const { ICONS_SHOWN } = await import("../site");
  if (!ICONS_SHOWN) return undefined;
  return (await import("../icons/read.server")).newestIconWeek();
}
const TTL = 10 * 60_000;
const input = memo(TTL, load);
/** Everything data stories draw from, cached per instance (settled values only; see memo.ts). */
export const dataInput = (): Promise<DataInput> => input();
/** W3d-c · drop this server's cached input (a removal: the next study build reads the rows again, without the removed app or work). */
export const forgetDataInput = () => input.clear();
/** The cached input when already loaded, without loading (the gallery reuses it). */
export const peekDataInput = (): DataInput | undefined => input.peek();

const CAP = "id,captured_at,source,page:signals->page,color:signals->color,skeleton:signals->skeleton,h1:signals->type->rendered->h1->>family,body:signals->type->rendered->body->>family,h1_size:signals->type->declared->h1->size_px,whitespace:signals->composition->whitespace_ratio,hero:signals->layout->>hero_media,radius:signals->layout->cta_radius_px,archive_url:signals->archive->>wayback_url";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
/** Every stored home/desktop capture of one brand (skeleton, colours, a few measured fields), oldest first. */
export const capturesOf = memoBy(TTL, async (domain: string): Promise<CaptureRaw[]> => {
  const { data, error } = await supabaseAnon().from("library_snapshots").select(CAP).eq("domain", domain).eq("page_type", "home").eq("viewport", "desktop").order("captured_at").limit(80);
  if (error) throw error;
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(r => ({ id: r["id"] as number, captured_at: r["captured_at"] as string, source: String(r["source"]), page: r["page"], color: r["color"], skeleton: r["skeleton"],
    h1: (r["h1"] as string | null) ?? null, body: (r["body"] as string | null) ?? null, h1_size: num(r["h1_size"]), whitespace: num(r["whitespace"]), hero: (r["hero"] as string | null) ?? null, radius: num(r["radius"]), archive_url: (r["archive_url"] as string | null) ?? null }));
}, { key: d => d, max: 60 });
export async function capturesFor(domains: string[]): Promise<Map<string, CaptureRaw[]>> {
  const out = new Map<string, CaptureRaw[]>();
  await Promise.all([...new Set(domains)].map(async d => { out.set(d, await capturesOf(d).catch(() => [])); }));
  return out;
}
