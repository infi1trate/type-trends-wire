// Roadmap 3 part 2 · a stored page is computed only when something it is made from has moved. Each record kind names the tables its
// body is made from and the grain of the clock it reads; its print is those tables' write counts and newest rows (one
// `read_record_sources()` request per pass, which is `story_build_sources()` plus a content print of the brand list), the clock at that
// grain, and the build stamp where the body depends on a switch in code. The sweep keeps the print of the last compute beside the
// record's check (`read_record_checks.print`, `scratch_at`); an equal print means the body would come out the same, so the record is
// re-timed without computing. Everything fails toward computing: no sources, no stored print, a malformed or different print (a smaller
// write count too: the database's counters start again from zero when it restarts), an unknown table, a kind not listed here. And
// whatever the print says, a record is computed from scratch at least every `scratchLimit`, so a table this list missed heals. Pure.
import { stableJson } from "../stable-json";
import type { Sources } from "../stories/build-inputs";
import { PER_BRAND, kindOf, maxAgeOf, type RecordKind } from "./records";

export const PRINT_VERSION = 1;
/** `hour`: the body reads the clock in whole days or longer windows that end now (a row leaves a seven-day window at the next hour);
 *  `day`: nothing in the body reads the clock as far as the code shows; it is still computed once a New York day. A body that shows
 *  the time more finely than that is not in this table at all. */
export type Grain = "hour" | "day";
export type KindPrint = { tables: readonly string[]; /** The brand list by its content print (never by its write count: it is rewritten far more often than it changes). */ sites: boolean; clock: Grain; /** The body depends on a switch, registry or rule in code: a deploy computes it once. */ build: boolean };

/** Captures, their tags and derived history rows, measured changes, their verdicts and marks. */
const LIB = ["library_snapshots", "library_tags", "library_events", "change_checks", "library_event_marks", "library_site_history_store"] as const;
const FORE = ["forecast_runs", "forecasts", "forecast_calls", "weekly_briefs", "chart_cards"] as const;
const STORIES = ["stories", "story_edits", "story_lines", "story_numbers", "story_texts", "story_kept_crops"] as const;
const PICS = ["site_crops", "site_thumbs", "surface_crops", "crop_quality", "brand_assets", "asset_grids", "thumb_optouts"] as const;
/** What the studies' shared input reads (data-stories/data.server.ts), with the studies' own texts and the stories they link. */
const STUDY = [...LIB, ...FORE, ...PICS, ...STORIES, "font_catalog", "app_icons", "art_works", "study_texts"] as const;

/** One row per record kind that may be re-timed by its print. Kinds left out are computed whenever they are due, as before:
 *  `brand-card` (dirtied per brand already), `moving-runs` (its body holds the present time once the next comparison is possible),
 *  `library` (it shows the AI reading status, read through views whose tables are not listed here), and the four front page records
 *  (written by the story build as well, cheap, and they follow every desk table a story can change). */
export const RECORD_PRINTS: Partial<Record<RecordKind, KindPrint>> = {
  "site-index": { tables: LIB, sites: true, clock: "hour", build: false },
  signals: { tables: [...LIB, ...FORE], sites: true, clock: "hour", build: false },
  // The reader's rebrands carry their wire match and the Google font list.
  rebrands: { tables: [...LIB, ...FORE, ...PICS, "font_catalog", "wire_items"], sites: true, clock: "hour", build: false },
  "quarter-series": { tables: [...LIB, ...FORE], sites: true, clock: "hour", build: false },
  "brand-similar": { tables: [...LIB, ...FORE], sites: true, clock: "day", build: true },
  "brand-sector": { tables: STUDY, sites: true, clock: "day", build: true },
  "data-story": { tables: STUDY, sites: true, clock: "hour", build: true },
  "data-index": { tables: STUDY, sites: true, clock: "hour", build: true },
  collections: { tables: STUDY, sites: true, clock: "hour", build: true },
  collection: { tables: STUDY, sites: true, clock: "hour", build: true },
  gallery: { tables: STUDY, sites: true, clock: "hour", build: true },
  digest: { tables: [...STUDY, "digest_sheets", "digest_texts", "panel_steps"], sites: true, clock: "hour", build: true },
  "brands-index": { tables: [...LIB, ...FORE, ...PICS, ...STORIES], sites: true, clock: "hour", build: false },
};

/** The pass's sources: every table's write count, some tables' newest row, and the brand list's content print. */
export type RecordSources = Sources & { sites: string | null };
export function recordSourcesOf(v: unknown): RecordSources | null {
  const o = v as { writes?: unknown; newest?: unknown; sites?: { print?: unknown } | null } | null;
  if (!o || typeof o !== "object" || !o.writes || typeof o.writes !== "object" || !o.newest || typeof o.newest !== "object") return null;
  const p = o.sites && typeof o.sites === "object" ? o.sites.print : null;
  return { writes: o.writes as Record<string, number>, newest: o.newest as Record<string, number | string | null>, sites: typeof p === "string" && p ? p : null };
}
const NY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** The clock at a grain: the hour (UTC text; every New York hour starts on one), or the New York day. */
export const clockAt = (grain: Grain, now: number): string => (grain === "hour" ? new Date(now).toISOString().slice(0, 13) : NY_DAY.format(new Date(now)));

/** Stored records that other records are computed from (a page reads the stored copy, up to its max age old, not the tables): each
 *  print carries the time these last really changed, so a record computed just before one of them was rewritten is computed again
 *  on the next pass. A record's own key is left out of its print. */
export const INPUT_RECORDS = ["site-index", "signals", "rebrands", "quarter-series"] as const;
export type RecordPrint = { v: number; src: Record<string, [number, number | string | null]>; rec: Record<string, string | null>; clock: string; sites?: string; build?: string };
/** A kind's print now; null when the kind has none, the sources are unknown, a table's count is missing, the brand list's print is
 *  missing, or the build is not known (then the record is computed as before and no print is stored). */
export function recordPrint(key: string, sources: RecordSources | null, now: number, build: string, /** When each of INPUT_RECORDS last changed (null: never recorded); undefined when unreadable. */ changed: Readonly<Record<string, string | null>> | null | undefined = {}): RecordPrint | null {
  const cfg = RECORD_PRINTS[kindOf(key) as RecordKind];
  if (!cfg || !sources || !changed) return null;
  const src: RecordPrint["src"] = {};
  for (const t of cfg.tables) { const w = sources.writes[t]; if (typeof w !== "number" || !Number.isFinite(w)) return null; src[t] = [w, sources.newest[t] ?? null]; }
  if (cfg.sites && !sources.sites) return null;
  if (cfg.build && !/^[0-9a-f]{7,40}$/i.test(build)) return null;
  const rec = Object.fromEntries(INPUT_RECORDS.filter(k => k !== key).map(k => [k, changed[k] ?? null]));
  return { v: PRINT_VERSION, src, rec, clock: clockAt(cfg.clock, now), ...(cfg.sites ? { sites: sources.sites! } : {}), ...(cfg.build ? { build } : {}) };
}
const HOUR = 3_600_000;
/** A record is computed from scratch at least this often whatever its print says: per-brand sets every 12 hours, the others at half
 *  the age a page will serve. */
export const BRAND_SCRATCH_MS = 12 * HOUR;
export const scratchLimit = (key: string): number => (kindOf(key) in PER_BRAND ? BRAND_SCRATCH_MS : maxAgeOf(key) / 2);

export type StoredPrint = { print: unknown; scratch_at: string | null | undefined };
/** What the sweep does with a due record: `skip` (re-time, no compute) only when the stored print is this pass's print and the last
 *  compute from scratch is recent enough. Otherwise compute, and why: `none` (no usable print on either side), `clock` (only the clock
 *  moved), `moved` (a source, the brand list, the build or the version differs), `scratch` (the safety net). */
export type PrintWhy = "skip" | "moved" | "clock" | "scratch" | "none";
export function printDecision(key: string, stored: StoredPrint | undefined, now: RecordPrint | null, t: number): PrintWhy {
  if (!now) return "none";
  const p = stored?.print as Partial<RecordPrint> | null | undefined;
  if (!p || typeof p !== "object" || Array.isArray(p) || p.v !== PRINT_VERSION || typeof p.clock !== "string" || !p.rec || typeof p.rec !== "object" || !p.src || typeof p.src !== "object" || Array.isArray(p.src)) return "none";
  if (stableJson(p) !== stableJson(now)) return stableJson({ ...p, clock: now.clock }) === stableJson(now) ? "clock" : "moved";
  const at = stored?.scratch_at ? Date.parse(stored.scratch_at) : NaN;
  return !Number.isFinite(at) || at > t + 60_000 || t - at >= scratchLimit(key) ? "scratch" : "skip";
}
/** Which parts of a stored print differ from this pass's (the sweep's finish row counts them, so a table or an input record that keeps
 *  pages from being re-timed shows by name): `src:<table>`, `rec:<input record>`, `sites`, `build`, `v`. The clock is not a part
 *  (`printDecision` names it apart). Pure; an unreadable stored print reads as everything having moved. */
export function printMovedBy(stored: unknown, now: RecordPrint): string[] {
  const p = (stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}) as Partial<RecordPrint>;
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const src = obj(p.src), rec = obj(p.rec), out: string[] = [];
  if (p.v !== now.v) out.push("v");
  for (const t of [...new Set([...Object.keys(now.src), ...Object.keys(src)])].sort()) if (stableJson(src[t] ?? null) !== stableJson(now.src[t] ?? null)) out.push(`src:${t}`);
  for (const k of [...new Set([...Object.keys(now.rec), ...Object.keys(rec)])].sort()) if ((rec[k] ?? null) !== (now.rec[k] ?? null)) out.push(`rec:${k}`);
  if ((p.sites ?? null) !== (now.sites ?? null)) out.push("sites");
  if ((p.build ?? null) !== (now.build ?? null)) out.push("build");
  return out;
}
