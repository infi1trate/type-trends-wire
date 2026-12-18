// Loads what studies draw from: anonymous SELECT-only reads of public tables and views, cached. No writes, no AI. E4: measured changes
// go through the story engine's truth rules (truth.ts: carousel, studio, integrity) before any study counts them.
import { AsyncLocalStorage } from "node:async_hooks";
import { countedPart, supabaseAnon } from "../mcp/supabase";
import { inPieces, inputPrint, pieceKey, piecesHead, storedWhole, type StoredInput, type StoredKey } from "../stories/build-inputs";
import type { RecordSources } from "../records/prints";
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
// Roadmap 3 part 2 · the shared input asks the database's functions instead of paging every brand's rows (the readers above and the
// chunked check readers stay as the fallback when a function fails), and, inside the stored-pages sweep only, keeps three of its parts
// in the service-role `story_build_inputs` with a print of their sources (stories/build-inputs.ts: no print, no row, another print or a
// malformed value all mean read as before). A reader's page never opens the store: it is carried by the sweep's own call.
export type StudyStore = { /** The pass's one sources read (records/prints.ts); null when it failed. */ sources: () => Promise<RecordSources | null>; read: () => Promise<Map<string, StoredInput>>; save: (key: StoredKey | `${StoredKey}:${number}`, print: unknown, value: unknown) => Promise<boolean> };
const storeScope = new AsyncLocalStorage<StudyStore>();
/** Run `f` (the sweep) with the studies' stored inputs readable and writable by the load it starts. */
export const withStudyStore = <T>(st: StudyStore, f: () => T): T => storeScope.run(st, f);
/** A value larger than this as JSON is stored in pieces, each a row under this size (stories/build-inputs.ts `inPieces`); one that would
 *  take more than PIECES_MAX rows is not stored (`<key>:too_large`: the load then reads it each time). */
export const STORED_MAX_BYTES = 1_000_000;
type Stamp = { domain: string; captured_at: string; source: string };
export type StampGroup = [domain: string, source: string, ids: number[], ats: string[]];
/** Every home desktop capture's id and time, one row per brand and source (`study_capture_stamps`), by keyset pages of 1,000. */
async function stampGroups(db: Db): Promise<StampGroup[]> {
  const out: StampGroup[] = [];
  for (let d = "", src = ""; ;) {
    const { data, error } = await db.rpc("study_capture_stamps", { p_domain: d, p_source: src, p_limit: 1000 });
    if (error) throw error;
    const rows = (data ?? []) as { domain: string; source: string; ids: number[]; ats: string[] }[];
    for (const r of rows) out.push([r.domain, r.source, r.ids, r.ats]);
    const last = rows.at(-1);
    if (rows.length < 1000 || !last) break;
    d = last.domain; src = last.source;
  }
  return out;
}
/** The stamps as the paged read gave them: one row per capture, in id order. Null when a group is malformed. Pure. */
export function stampsOf(groups: unknown): Stamp[] | null {
  if (!Array.isArray(groups)) return null;
  const rows: (Stamp & { id: number })[] = [];
  for (const g of groups as unknown[]) {
    if (!Array.isArray(g) || typeof g[0] !== "string" || typeof g[1] !== "string" || !Array.isArray(g[2]) || !Array.isArray(g[3]) || g[2].length !== g[3].length) return null;
    for (let k = 0; k < g[2].length; k++) { const id = g[2][k], at = g[3][k]; if (typeof id !== "number" || typeof at !== "string") return null; rows.push({ id, domain: g[0], captured_at: at, source: g[1] }); }
  }
  return rows.sort((a, b) => a.id - b.id).map(r => ({ domain: r.domain, captured_at: r.captured_at, source: r.source }));
}
/** Snapshot ids per `study_snaps` call (the function answers one row per id at most, so the calls are known beforehand). */
export const SNAP_FN_CHUNK = 1000;
async function snapsByFn(db: Db, ids: number[]): Promise<SnapMeta[]> {
  const [{ bounded }, { PAGES_AT_ONCE }] = await Promise.all([import("../stories/load-plan"), import("../integrity.server")]);
  const { v2First } = await import("../fn-v2");
  const parts = await v2First("study_snaps", fn => bounded(chunked(ids, SNAP_FN_CHUNK), PAGES_AT_ONCE, async part => {
    const { data, error } = await (db as unknown as { rpc: (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }).rpc(fn, { p_ids: part });
    if (error) throw error;
    return ((data ?? []) as { id: number; skeleton: boolean; palette: unknown }[]).map(r => ({ id: r.id, skeleton: r.skeleton === true, palette: paletteOf(r.palette) }));
  }));
  return parts.flat();
}
/** The stored form of the snaps: the ids asked, and per capture its id, skeleton flag and palette pairs. */
export type SnapsKept = { ids: number[]; rows: [number, 0 | 1, [string, number][]][] };
export const snapsKept = (ids: number[], snaps: SnapMeta[]): SnapsKept => ({ ids, rows: snaps.map(s => [s.id, s.skeleton ? 1 : 0, s.palette.map(p => [p.hex, p.share] as [string, number])]) });
/** The stored snaps, only when they were read for exactly these ids; null otherwise or when malformed. Pure. */
export function snapsStored(value: unknown, ids: number[]): SnapMeta[] | null {
  const v = value as Partial<SnapsKept> | null;
  if (!v || !Array.isArray(v.ids) || !Array.isArray(v.rows) || v.ids.length !== ids.length) return null;
  for (let k = 0; k < ids.length; k++) if (v.ids[k] !== ids[k]) return null;
  const out: SnapMeta[] = [];
  for (const r of v.rows as unknown[]) {
    if (!Array.isArray(r) || typeof r[0] !== "number" || (r[1] !== 0 && r[1] !== 1) || !Array.isArray(r[2])) return null;
    const palette: SnapMeta["palette"] = [];
    for (const p of r[2] as unknown[]) { if (!Array.isArray(p) || typeof p[0] !== "string" || typeof p[1] !== "number") return null; palette.push({ hex: p[0], share: p[1] }); }
    out.push({ id: r[0], skeleton: r[1] === 1, palette });
  }
  return out;
}
/** The stored countable changes, only when every row has the fields a study reads; null otherwise. Pure. */
export function truthStored(value: unknown): EventRow[] | null {
  if (!Array.isArray(value)) return null;
  for (const x of value as Record<string, unknown>[]) if (!x || typeof x["id"] !== "number" || typeof x["domain"] !== "string" || typeof x["type"] !== "string" || typeof x["source"] !== "string" || typeof x["at"] !== "string") return null;
  return value as EventRow[];
}
const bytesOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v ?? null)).length;
/** How long the last load on this server took, by part (ms), and how much it read: the sweep's run row carries it, so the slow part is
 *  read from job_runs instead of guessed. */
export type InputLoad = { at: number; ms: Record<string, number>; rows: Record<string, number>; /** Roadmap 3 part 2 · requests per part and their summed header ms, when the load ran inside a counted call (the sweep). */ reqs?: Record<string, number>; req_ms?: Record<string, number> };
let lastLoad: InputLoad | undefined;
export const dataInputLoad = (): InputLoad | undefined => lastLoad;
/** `plain`: the readers as they were before part 2 (paged stamps, chunked snaps and checks), for comparisons. `store`: the stored
 *  inputs (the sweep's); none for a reader's page. */
export type LoadOptions = { plain?: boolean; store?: StudyStore | undefined; db?: Db; /** The most one stored row holds (tests). */ maxBytes?: number };
export async function loadDataInput(o: LoadOptions = {}): Promise<DataInput> {
  const db = o.db ?? supabaseAnon(), ms: Record<string, number> = {}, t0 = Date.now(), fn = !o.plain;
  // The stored inputs and the print of their sources: two small-count requests, asked once, only inside the sweep.
  const st = fn ? o.store : undefined, used: Record<string, number> = {}, saves: Promise<unknown>[] = [];
  const kept = st ? Promise.all([st.sources().catch(() => null), st.read().catch(() => new Map<string, StoredInput>())]) : Promise.resolve([null, new Map<string, StoredInput>()] as const);
  const printOf = async (key: StoredKey) => { const [src] = await kept; return inputPrint(key, src, key === "study:truth" ? { sites: src?.sites ?? null } : {}); };
  /** The stored value of `key` when its print is today's and `decode` accepts it; else `read`, saved afterwards when small enough. */
  const keptOr = async <T, K>(key: StoredKey, decode: (v: unknown) => T | null, read: () => Promise<T>, encode: (v: T) => K): Promise<T> => {
    if (!st) return read();
    const [src, rows] = await kept, print = key === "study:truth" && !src?.sites ? null : await printOf(key), hit = storedWhole(key, rows, print);
    if (hit != null) { const v = decode(hit); if (v) { used[key] = 1; return v; } }
    const v = await read();
    if (print) {
      const value = encode(v), max = o.maxBytes ?? STORED_MAX_BYTES;
      if (value == null) { /* read by the fallback: nothing to keep */ } else if (bytesOf(value) <= max) saves.push(st.save(key, print, value).catch(() => false));
      else {
        // Too large for one row: the pieces first, then the head that names them (a head is written only over a whole set).
        const parts = inPieces(value, max);
        if (!parts) used[`${key}:too_large`] = 1;
        else saves.push(Promise.all(parts.map((p, n) => st.save(pieceKey(key, n), print, p))).then(ok => (ok.every(Boolean) ? st.save(key, print, piecesHead(parts.length)) : false)).catch(() => false));
      }
    }
    return v;
  };
  // Each part runs under its own count (mcp/supabase.ts `countedPart`: nothing is counted unless the caller opened a meter's scope).
  const count = { reqs: {} as Record<string, number>, req_ms: {} as Record<string, number> };
  const part = <T>(name: string, f: () => PromiseLike<T>): Promise<T> => countedPart(name, count, f);
  const timed = <T>(name: string, f: () => PromiseLike<T>): Promise<T> => part(name, f).finally(() => { ms[name] = Date.now() - t0; });
  const { readerRunId } = await import("../real-runs");
  type RawRow = { id: number; domain: string; type: string; source: string; effective_at: string | null; detected_at: string | null; snapshot_id: number | null; prev_snapshot_id: number | null; before: unknown; after: unknown };
  const sitesP = part("sites", () => pages<SiteInfo>((f, t) => db.from("library_sites").select("domain,name,sector,active").order("domain").range(f, t) as never));
  let eventRows = 0;
  /** The changes a study may count: the measured changes through the truth rules. Stored whole (the result, not the raw changes). */
  const truth = async (): Promise<EventRow[]> => {
    const [sites, events] = await Promise.all([sitesP, timed("events", () => pages<RawRow>((f, t) => db.from("library_events").select("id,domain,type,source,effective_at,detected_at,snapshot_id,prev_snapshot_id,before,after").eq("page_type", "home").eq("viewport", "desktop").in("type", [...MEASURED_EVENT_TYPES]).order("id").range(f, t) as never))]);
    eventRows = events.length;
    const t2 = Date.now();
    const raw = events.flatMap(e => { const at = e.effective_at ?? e.detected_at; return at ? [{ id: e.id, domain: e.domain, type: e.type, source: e.source, at, snapshot_id: e.snapshot_id, prev_snapshot_id: e.prev_snapshot_id, before: e.before, after: e.after }] : []; });
    // I3b: a study counts changes of brands tracked now only.
    const tracked = new Set(sites.filter(s => s.active).map(s => s.domain));
    return part("truth", () => truthful(db, raw.filter(e => tracked.has(e.domain)), sites, fn)).finally(() => { ms["truth"] = Date.now() - t2; });
  };
  const evP = keptOr("study:truth", truthStored, truth, v => v);
  evP.catch(() => undefined);
  const [sites, history, ev, runId, crops, signals, stamps] = await Promise.all([
    sitesP,
    timed("history", () => historyRows<HistRow>(db, HIST)),
    evP,
    part("run", () => readerRunId(db).catch(() => null)),
    timed("crops", () => import("../read.server").then(m => m.allCrops()).catch(() => [] as CropRow[])),
    timed("signals", () => import("../signals.server").then(m => m.latestSignals("all")).catch(() => null)),
    timed("stamps", async (): Promise<Stamp[]> => {
      const paged = () => pages<Stamp>((f, t) => db.from("library_snapshots").select("domain,captured_at,source").eq("page_type", "home").eq("viewport", "desktop").order("id").range(f, t) as never);
      if (!fn) return paged();
      // Stored as the function's groups; the rows a study reads are rebuilt from them (same rows, in id order).
      let groups: StampGroup[] | null = null;
      const viaFn = async () => { groups = await stampGroups(db); const rows = stampsOf(groups); if (!rows) throw new Error("stamps malformed"); return rows; };
      return keptOr<Stamp[], StampGroup[] | null>("study:stamps", stampsOf, () => viaFn().catch(() => { groups = null; return paged(); }), () => groups);
    }),
  ]);
  const t1 = Date.now(), snapIds = [...new Set(history.map(r => r.snapshot_id).filter((x): x is number => x != null))];
  const [snaps, rebrands] = await Promise.all([
    part("snaps", () => (fn ? keptOr("study:snaps", v => snapsStored(v, snapIds), () => snapsByFn(db, snapIds).catch(() => snapMeta(db, snapIds)), v => snapsKept(snapIds, v)) : snapMeta(db, snapIds))).finally(() => { ms["snaps"] = Date.now() - t1; }),
    part("rebrands", () => import("../rebrands.server").then(m => m.readerRebrands()).then(r => r.rows.map(x => ({ id: x.id, domain: x.domain, at: x.confirmed_at, source: x.source }))).catch(() => [])).finally(() => { ms["rebrands"] = Date.now() - t1; }),
  ]);
  const t3 = Date.now();
  // 6 Dec · the museum's input is read only while MUSEUM_SHOWN is on, as the icons' is: withheld, no study, index row or view reads it
  // (registry `withheld` stands before every use), and it was the longest part of this load by far: 11.4 s of 15.0 s at 11:46 am,
  // nearly all of it `allBrandPalettes` paging through every live home capture (7,643 rows, eight requests in a row, a page more
  // each week). Before the museum goes on, that read has to be made cheap (art/read.server.ts).
  const [art, icons] = await Promise.all([
    MUSEUM_SHOWN ? part("museum", () => museumInput(sites).catch(() => undefined)).finally(() => { ms["museum"] = Date.now() - t3; }) : undefined,
    part("icons", () => iconsInput().catch(() => undefined)).finally(() => { ms["icons"] = Date.now() - t3; }),
  ]);
  // A stored input computed on this load is saved before the load answers (a failed save only means it is read again next time).
  if (saves.length) await part("save", () => Promise.all(saves));
  ms["first"] = t1 - t0; ms["art"] = Date.now() - t3; ms["all"] = Date.now() - t0;
  lastLoad = { at: Date.now(), ms, rows: { sites: sites.length, history: history.length, snaps: snapIds.length, events: used["study:truth"] ? ev.length : eventRows, stamps: stamps.length, ...Object.fromEntries(Object.entries(used).map(([k, n]) => [`stored_${k.replace("study:", "")}`, n])) }, ...(Object.keys(count.reqs).length ? count : {}) };
  return { ...(art ? { art } : {}), ...(icons?.length ? { icons } : {}), now: Date.now(), sites, history, snaps, captures: stamps.map(c => ({ domain: c.domain, at: c.captured_at, source: c.source })), events: ev, rebrands, crops, runId: typeof runId === "number" && runId >= 0 ? runId : null,
    headline: (signals?.signals ?? []).filter(s => s.tier === "headline").map(s => ({ key: s.key, name: s.name })) };
}
/** E4 · the changes a study may count (truth.ts), with the carousel flags and integrity verdicts read anonymously. */
async function truthful(db: Db, raw: RawEvent[], sites: SiteInfo[], /** Ask `story_build_carousel` and `story_build_checks` first (the chunked readers when one fails), as the story build does. */ fn = false): Promise<EventRow[]> {
  const [{ carouselSnapshots }, { latestChecks, checksNow, appliedChecks }] = await Promise.all([import("../carousel.server"), import("../integrity.server")]);
  const live = raw.filter(e => e.source === "live").map(e => e.id);
  const [carousel, checks] = await Promise.all([
    carouselSnapshots(db, raw.flatMap(e => [e.snapshot_id, e.prev_snapshot_id]), { fn }).catch(() => new Set<number>()),
    (fn ? checksNow(db, live, null).then(appliedChecks).catch(() => latestChecks(db, live)) : latestChecks(db, live)).catch(() => null),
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
const load = () => loadDataInput({ store: storeScope.getStore() });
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
