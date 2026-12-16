// Roadmap 3 · phase 1 · brand cards by the chunk: everything `computeBrandCard` reads for one brand is read here once for a whole
// chunk of brands (one request per table with `.in("domain", …)`, the checks through the story build's function), so a chunk's
// requests do not grow with its size. Per-brand limits stay per brand: the chunk's rows are read whole, newest first, and each brand
// keeps its own newest 80 changes, 300 audit changes, 60 thumbs and 8 captures. The card itself is made by the same pure code
// (`cardFromParts`). Any failed read throws, and the caller falls back to the per-brand path: a broken read costs speed, never cards.
import { supabaseAnon } from "./mcp/supabase";
import { pagedRows } from "./paged";
import { isNoneBody, maxAgeOf, usable, brandKey } from "./records/records";
import { MOVES_DAYS, type AuditRows, type AuditSiteIn, type ForecastIn } from "./agency/audit";
import type { EventRow, RebrandRow } from "./agency/changes";
import type { ThumbRow } from "./thumbs";
import type { SimilarResult } from "./similar";
import type { BrandCard } from "./brand-page";

type Db = ReturnType<typeof supabaseAnon>;
const must = <T,>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
const byDomain = <R extends { domain: string }>(rows: R[]) => { const m = new Map<string, R[]>(); for (const r of rows) { const a = m.get(r.domain); if (a) a.push(r); else m.set(r.domain, [r]); } return m; };
/** The most brands one chunk reader call takes (the sweep's chunk size). */
export const CARD_CHUNK_MAX = 12;
export const FEED_PER_BRAND = 80, AUDIT_EVENTS_PER_BRAND = 300, THUMBS_PER_BRAND = 60, CAPTURES_PER_BRAND = 8;
const AUDIT_EVENT_COLS = ["id", "domain", "type", "before", "after", "detected_at", "source", "page_type", "viewport", "sector", "summary"] as const;

/** The cards of these brands, in the same order: the card, `null` for a domain that is not an active library brand, `undefined` for a
 *  brand whose own card could not be made (the caller's per-brand path then gives the reason). Throws when a chunk read fails. */
export async function computeBrandCards(domains: string[], now = new Date()): Promise<(BrandCard | null | undefined)[]> {
  if (!domains.length) return [];
  const db = supabaseAnon(), since = +now - MOVES_DAYS * 864e5;
  const [br, read, { latestSignals }, { readerRebrands }, { readerRunId }, { forecastRunRows }, integrity, { splitChecked }] = await Promise.all([import("./brand-read.server"), import("./read.server"), import("./signals.server"), import("./rebrands.server"), import("./real-runs"), import("./forecast-rows.server"), import("./integrity.server"), import("./integrity")]);
  // One wave: a request per table for the whole chunk, beside what is the same for every brand (stored records and the reader's run:
  // each kept in memory by its own reader, so a pass reads them once).
  const [lib, history, evAll, thumbsAll, run, caps, similarRows, index, { tiers }, rebrandAll, runId] = await Promise.all([
    db.from("library_sites").select("domain,sector,name,active,last_snapshot_at,last_change_at").in("domain", domains).then(must),
    db.from("library_site_history_rows").select("domain,theme,h1_family,webfont,h1_tracking,css_features,frameworks,hero_media,ai_tags").in("domain", domains).eq("now", true).then(must),
    pagedRows<EventRow>((f, t) => db.from("library_event_feed").select(br.EVENT_COLS).in("domain", domains).eq("source", "live").eq("viewport", "desktop").order("detected_at", { ascending: false }).order("id", { ascending: false }).range(f, t) as never).then(must),
    pagedRows<ThumbRow & { domain: string }>((f, t) => db.from("site_thumbs").select("domain,captured_at,viewport,path,width,height,bytes,variants").in("domain", domains).order("captured_at", { ascending: false }).order("id", { ascending: false }).range(f, t) as never).then(must),
    db.from("forecast_runs").select("id,data_through:model_card->>data_through").eq("status", "ok").order("id", { ascending: false }).limit(1).maybeSingle().then(must),
    pagedRows<{ id: number; domain: string; hero: string | null; theme: string | null }>((f, t) => db.from("library_snapshots").select("id,domain,hero:signals->layout->>hero_media,theme:signals->color->>theme").in("domain", domains).eq("page_type", "home").eq("viewport", "desktop").eq("source", "live").order("captured_at", { ascending: false }).order("id", { ascending: false }).range(f, t) as never).then(must),
    db.from("read_records").select("key,body,computed_at").in("key", domains.map(d => brandKey("brand-similar", d))).then(must),
    read.siteTraitIndex(), latestSignals("all"), readerRebrands(), readerRunId(db as never),
  ]);
  const active = new Map((lib ?? []).filter(s => s.active).map(s => [s.domain, s]));
  const capsBy = byDomain(caps), evBy = byDomain(evAll), thumbsBy = byDomain(thumbsAll), histBy = new Map((history ?? []).map(h => [h.domain, h]));
  const feedBy = new Map([...active.keys()].map(d => [d, (evBy.get(d) ?? []).filter(e => e.type !== "new_surface").slice(0, FEED_PER_BRAND)]));
  const newest = [...active.keys()].flatMap(d => capsBy.get(d)?.[0]?.id ?? []);
  // Second wave: the newest capture's signals (by id), the reader run's rows (kept six hours by their reader) and the changes' checks.
  const feedIds = [...feedBy.values()].flatMap(rows => rows.map(e => e.id));
  const [snaps, runRows, checks] = await Promise.all([
    newest.length ? db.from("library_snapshots").select("domain,captured_at,signals").in("id", newest).then(must) : Promise.resolve([]),
    forecastRunRows(runId),
    integrity.checksNow(db as never, feedIds, null).then(integrity.appliedChecks, () => null),
  ]);
  const snapBy = new Map((snaps ?? []).map(s => [s.domain, s]));
  const familiesOf = (signals: unknown) => ["h1", "body"].map(k => { const v = (signals as { type?: { rendered?: Record<string, { family?: unknown }> } } | null)?.type?.rendered?.[k]?.family; return typeof v === "string" ? v : null; }).filter((x): x is string => !!x);
  const families = [...new Set([...active.keys()].flatMap(d => familiesOf(snapBy.get(d)?.signals ?? null)))];
  const google = families.length ? must(await db.from("font_catalog").select("family").eq("source", "google").in("family", families)) ?? [] : [];
  const similarBy = new Map(((similarRows ?? []) as { key: string; body: unknown; computed_at: string }[]).map(r => [r.key, r]));

  return Promise.all(domains.map(async (d): Promise<BrandCard | null | undefined> => {
    const s = active.get(d);
    if (!s) return null;
    try {
      const snap = snapBy.get(d), h = histBy.get(d);
      const site: AuditSiteIn = { domain: d, status: "tracked", site: { sector: s.sector, name: s.name, last_snapshot_at: s.last_snapshot_at, last_change_at: s.last_change_at }, signals: snap?.signals ?? null, captured_at: snap?.captured_at ?? s.last_snapshot_at, history: h ? { theme: h.theme, h1_family: h.h1_family, webfont: h.webfont, h1_tracking: h.h1_tracking, css_features: h.css_features, frameworks: h.frameworks, hero_media: h.hero_media, ai_tags: h.ai_tags } : null } as AuditSiteIn;
      const scopes = new Set(["all", s.sector]), mine = new Set(familiesOf(site.signals));
      const auditEvents = (evBy.get(d) ?? []).filter(e => Date.parse(e.detected_at) >= since).slice(0, AUDIT_EVENTS_PER_BRAND).map(e => Object.fromEntries(AUDIT_EVENT_COLS.map(c => [c, (e as unknown as Record<string, unknown>)[c]])) as unknown as EventRow);
      const rebrands: RebrandRow[] = rebrandAll.rows.filter(x => x.source === "live" && x.domain === d).map(x => ({ domain: x.domain, sector: x.sector, name: x.name, confirmed_at: x.confirmed_at, read: x.read, reasons: x.reasons, effective_at: x.effective_at, seasonal: x.seasonal }));
      const forecasts: ForecastIn[] = runRows.filter(r => scopes.has(r.scope)).map(r => ({ dimension: r.dimension, value: r.value, scope: r.scope, stage: r.stage, current_share: r.current_share, momentum: r.momentum })) as ForecastIn[];
      const audit: AuditRows = { domains: [d], sector: null, now: now.toISOString(), sites: [site], events: auditEvents, rebrands, forecasts, google: google.filter(g => mine.has(g.family)).map(g => g.family), thumbs: (thumbsBy.get(d) ?? []).slice(0, THUMBS_PER_BRAND) as ThumbRow[], dataThrough: (run as { data_through?: string | null } | null)?.data_through ?? null };
      const feed = feedBy.get(d) ?? [];
      // The changes that pass the integrity check; when the function could not be asked, this brand's own read (fails closed).
      const events = checks ? splitChecked(feed, checks).tape : (await integrity.checkedEvents(db as never, feed)).tape;
      const kept = similarBy.get(brandKey("brand-similar", d));
      const similar = (kept && usable(kept, Date.now(), maxAgeOf(kept.key)) ? (isNoneBody(kept.body) ? null : kept.body) : await br.computeBrandSimilar(d)) as SimilarResult;
      return await br.cardFromParts(d, { audit, events, index, tiers, similar, recent: (capsBy.get(d) ?? []).slice(0, CAPTURES_PER_BRAND).map(r => ({ hero: r.hero, theme: r.theme })) });
    } catch { return undefined; }
  }));
}
